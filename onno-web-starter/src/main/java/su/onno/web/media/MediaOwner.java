package su.onno.web.media;

import java.util.UUID;

/** A persisted record whose current permissions govern a binary, independent of its storage key. */
public record MediaOwner(String kind, String name, UUID id) {}
