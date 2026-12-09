# Media uploads (binary ingestion)

The framework ingests binary files — images, attachments — by **streaming them to a storage backend
and persisting only a reference URL**, rather than base64-encoding bytes into a field's string value.
This keeps request bodies and database columns small, and gives API-only clients a way to upload raw
bytes without object-storage credentials of their own.

## Endpoint

```
POST /api/media        multipart: file, ownerKind, ownerName, ownerId
  → 200 { "key", "url", "contentType", "size", "filename" }

GET  /api/media/{key}  → authorized bytes; Cache-Control: no-store
```

`POST` validates the content type against the allow-list and the size against the configured cap,
streams the file to the active `MediaStorage`, and returns a reference. Persist the `url` into a
`String` attribute (single value) or newline-join several for a gallery — the same attach-by-URL
shape the generic catalog/document API already accepts. Both endpoints require authentication. `POST` also requires write access to the persisted owner
and is CSRF-protected. `GET` checks current read access to that owner before opening storage.

`GET /api/media/{key}` serves bytes for backends the framework streams (the filesystem default).
Custom backends must implement `MediaStorage.load` and keep objects private. HTTP uploads return
a framework URL, even if the storage backend returns a different URL internally.
The response always sends `X-Content-Type-Options: nosniff`. Known safe raster image types
(`png`, `jpeg`, `gif`, `webp`, and `avif`) render inline; every other type, including HTML and SVG,
uses `Content-Disposition: attachment` so an uploaded active document cannot execute in the
application origin.

## Upload fields in the UI

Give a `String` field an upload `input` in the entity's customization (`src/main/ui/entities/*.ts`);
the record form then streams the file on drop/select and stores the returned URL, and the list shows
an image as a thumbnail:

```ts
export const books = {
  fields: {
    coverUrl: { label: "Cover", input: "image" },   // single image
  },
} satisfies EntityCustomization<"Books">;
```

The other upload inputs are `"avatar"` (small round image), `"images"` (several images,
newline-joined URLs) and `"file"` (any file type).

Base64 `data:` image values are not rendered; store images through the media upload endpoint.

## Message attachments

The CRM inbox uses the same endpoint for outbound attachments: the composer uploads each file and
sends the returned URLs with the reply, which `ConversationMessage.attachments` stores newline-joined
and the channel adapters read back through `MediaStorage.load` to upload to the provider. Only URLs
this application issued are accepted. See
[the CRM module contract](../onno-crm-starter/README.md#attachments).

## Configuration (`onno.media.*`)

| Property | Default | Meaning |
| --- | --- | --- |
| `onno.media.enabled` | `true` | Wire the endpoint and the default filesystem storage. |
| `onno.media.max-file-size` | `10MB` | Largest accepted upload. Also raises Spring's 1 MB multipart default to match. |
| `onno.media.allowed-content-types` | _(empty = any)_ | Exact (`image/png`) or wildcard-subtype (`image/*`) types to accept. |
| `onno.media.public-base-path` | `/api/media` | URL prefix the filesystem backend builds reference URLs from. |
| `onno.media.filesystem.directory` | `${java.io.tmpdir}/onno-media` | Where the filesystem backend writes. Set an absolute, persistent path in production. |

## Pluggable storage (the `MediaStorage` SPI)

`su.onno.web.media.MediaStorage` is the backend SPI:

```java
StoredMedia store(InputStream content, String filename, String contentType, long size);
default Optional<LoadedMedia> load(String key) { return Optional.empty(); }
```

The framework ships `FilesystemMediaStorage` (date-sharded, path-traversal-safe) as the default. It
backs off the moment an application — or a commercial connector — contributes its own `MediaStorage`
bean, so swapping in S3-compatible object storage is done by addition, not by editing the framework:

```java
@Bean
MediaStorage s3MediaStorage(/* your S3 client + config */) {
    return new MyS3MediaStorage(...);  // store() → PutObject; load() → private GetObject stream
}
```

The HTTP endpoint always returns a framework route. Implement `load` to stream from a private
bucket; public or independently signed object URLs are outside the record authorization boundary.

## Record ownership and migration

Every upload supplies `ownerKind` (`catalogs` or `documents`), `ownerName` (model/logical name),
and `ownerId` (a saved record UUID). The server checks entity grants, record scope, existence,
soft deletion and read-only mode before storing bytes. The immutable key-to-owner association is
kept in `onno_media_owners` in the application's database and survives restarts. A GET rechecks
current permissions, so changing a tenant assignment or deleting the record revokes access.
Missing, unbound and inaccessible files all return 404. Responses use `no-store`; immutable keys
do not make permissions immutable. HEAD follows the same GET authorization.

The built-in record form asks you to save a new record before uploading files. This is an intentional
API change: upload fields that are mandatory at creation need a host-defined creation workflow.
Custom controls import `uploadMedia` from `@onno/ui` and pass the owner:
`uploadMedia(file, { kind: "catalogs", name: "Books", id })`.
Replacing the URL in another record does not transfer ownership or grant access to the binary.
For the same reason **Duplicate** does not copy uploaded files: the draft starts with its media
fields empty, and the copy gets its own uploads once it is saved. The server-side copy
(`POST /api/{catalogs|documents}/{name}/{id}/duplicate`, the list's clipboard paste) follows the
same rule, so it answers 422 for an entity whose upload field is `required`.

CRM uploads use `ownerKind=crm`, `ownerName=conversations`, and the conversation UUID. Reads and
uploads apply the existing workspace/customer/personal-mailbox policy. Imported attachments,
including Gmail's lazy media keys, derive their owner from persisted messages through the indexed
`onno_crm_media_refs` projection (written with every message save; messages that predate it are
projected on the first lookup after startup). The projection maps a key to messages, so an
attachment follows a message that a consolidation moves to another conversation. Submitted reply
attachments must be readable by the sender before they can be queued or sent; trusted code calling
`ConversationService.addMessage` without a principal is not checked.

Previously uploaded generic files have no trustworthy owner association and are denied by default,
so **after upgrading, every existing cover, avatar and attachment returns 404 until it is bound**.
`MediaAccessService.bindReferencedRecords()` does that for the common case: it scans the String
attributes of every catalog and document (tabular-section rows count for their parent record) and
binds each unbound key to the one record that refers to it. It never changes an existing binding,
so it is safe to repeat. Run it once after the upgrade:

```java
@Bean
ApplicationRunner bindLegacyMedia(MediaAccessService media) {
    return args -> {
        var report = media.bindReferencedRecords();
        log.info("Media owners: {} bound, {} already bound, {} ambiguous: {}",
                report.bound(), report.alreadyBound(), report.ambiguous().size(), report.ambiguous());
    };
}
```

It is not run automatically, because a stored reference could be written by anyone who could edit
that record: adopting it as ownership is the application's decision. A key that several records
refer to is left unbound and reported in `ambiguous()`; settle those, and anything stored outside
record fields, with `MediaAccessService.bind(key, new MediaOwner("catalogs", "Books", recordId))`.
Bind each key once; conflicting bindings fail. Do not infer ownership from an arbitrary
caller-supplied URL. Keep the ownership table with the application's backups. Trusted imports can bind after storing, or supply a `MediaOwnerPolicy` for dedicated
record types whose server-side associations and access checks they own.
