package su.onno.crm.service;

import jakarta.annotation.PostConstruct;
import java.nio.charset.StandardCharsets;
import java.security.Principal;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import su.onno.crm.domain.*;
import su.onno.crm.repository.*;
import su.onno.error.AccessDeniedException;
import su.onno.error.FrameworkException;
import su.onno.error.OperationRejectedException;
import su.onno.service.AccessService;

/** String identities and CRM links around a host-owned customer catalog. Never writes host fields. */
public class CrmContactService {
    private final CrmCustomerBinding<?> binding;
    private final ConversationRepository conversations;
    private final ContactIdentityRepository identities;
    private final CrmWorkspaceService workspace;
    private final JdbcTemplate jdbc;
    private final AccessService access;
    private org.springframework.beans.factory.ObjectProvider<su.onno.service.RecordAccess> recordAccess;
    private org.springframework.beans.factory.ObjectProvider<su.onno.service.AccessSubjectResolver> subjects;

    /**
     * Apply the bound customer catalog's {@code RecordAccessPolicy} on top of {@code readableWhen}:
     * a customer outside the viewer's record scope is unreadable here too, so the inbox, contact
     * panel and merge commands never surface it.
     */
    /** Manual wiring (tests, non-Spring use); Spring injects lazily through {@link #lazyRecordAccess}. */
    public void setRecordAccess(su.onno.service.RecordAccess recordAccess, su.onno.service.AccessSubjectResolver subjects) {
        this.recordAccess = provider(recordAccess);
        this.subjects = provider(subjects);
    }

    /**
     * Resolved on first use, not at construction: the subject resolver depends on every EntityView,
     * and host views commonly depend on CRM services, which would otherwise form a creation cycle.
     */
    @org.springframework.beans.factory.annotation.Autowired
    void lazyRecordAccess(org.springframework.beans.factory.ObjectProvider<su.onno.service.RecordAccess> recordAccess,
                          org.springframework.beans.factory.ObjectProvider<su.onno.service.AccessSubjectResolver> subjects) {
        this.recordAccess = recordAccess;
        this.subjects = subjects;
    }

    private static <T> org.springframework.beans.factory.ObjectProvider<T> provider(T value) {
        return new org.springframework.beans.factory.ObjectProvider<>() {
            @Override public T getObject() { return value; }
            @Override public T getObject(Object... args) { return value; }
            @Override public T getIfAvailable() { return value; }
            @Override public T getIfUnique() { return value; }
        };
    }

    /** The subset of canonical customer ids inside the viewer's record scope (all when unscoped). */
    private Set<UUID> inRecordScope(Collection<UUID> canonicalIds, Principal principal) {
        var recordAccess = this.recordAccess == null ? null : this.recordAccess.getIfAvailable();
        var subjects = this.subjects == null ? null : this.subjects.getIfAvailable();
        if (recordAccess == null || subjects == null || canonicalIds.isEmpty()) return new HashSet<>(canonicalIds);
        Class<?> type = binding.catalog().type();
        var subject = subjects.resolve(principal);
        if (!recordAccess.policies().isScoped(type, subject, su.onno.access.AccessMode.READ)) {
            return new HashSet<>(canonicalIds);
        }
        return recordAccess.filter(subject, type, canonicalIds, su.onno.access.AccessMode.READ);
    }

    public CrmContactService(CrmCustomerBinding<?> binding, ConversationRepository conversations,
            ContactIdentityRepository identities, CrmWorkspaceService workspace, JdbcTemplate jdbc, AccessService access) {
        this.binding=binding;this.conversations=conversations;this.identities=identities;
        this.workspace=workspace;this.jdbc=jdbc;this.access=access;
    }
    @PostConstruct public void initialize() {
        jdbc.execute("CREATE TABLE IF NOT EXISTS onno_crm_catalog_binding (role VARCHAR(20) PRIMARY KEY, catalog_name VARCHAR(200) NOT NULL)");
        var names=jdbc.query("SELECT catalog_name FROM onno_crm_catalog_binding WHERE role='customer'",(r,n)->r.getString(1));
        if(names.isEmpty())jdbc.update("INSERT INTO onno_crm_catalog_binding(role,catalog_name) VALUES ('customer',?)",catalogName());
        else if(!names.getFirst().equals(catalogName()))throw new IllegalStateException("CRM customer catalog changed; migrate CRM links explicitly before rebinding");
        jdbc.execute("CREATE TABLE IF NOT EXISTS onno_crm_customer_redirect (source UUID PRIMARY KEY,target UUID NOT NULL)");
    }
    public String catalogName() { return binding.catalog().name(); }
    public UUID canonical(UUID id) {
        for(int n=0;n<100;n++) {
            var targets=jdbc.query("SELECT target FROM onno_crm_customer_redirect WHERE source=?",(r,i)->r.getObject(1,UUID.class),id);
            if(targets.isEmpty()) return id;
            id=targets.getFirst();
        }
        throw new FrameworkException("Contact redirect cycle");
    }
    public boolean canRead(UUID id, Principal principal) {
        UUID canonicalId=canonical(id);
        return access.canRead(principal,"catalog",catalogName()) && binding.catalog().canRead(canonicalId,principal)
                && inRecordScope(List.of(canonicalId),principal).contains(canonicalId);
    }

    /**
     * Every merge redirect in one read, as a source → target map.
     *
     * <p>{@link #canonical(UUID)} costs a query, which is the right shape for one contact and the
     * wrong one for a list: an inbox page asking it per conversation turned a single screen into
     * hundreds of round trips. The table only holds contacts somebody merged, so it is small enough
     * to resolve from memory, and the chain-walking and cycle guard are the same as the single-id
     * path — they are simply applied to a map that was fetched once.</p>
     */
    public Map<UUID,UUID> redirects() {
        var direct=new java.util.HashMap<UUID,UUID>();
        jdbc.query("SELECT source,target FROM onno_crm_customer_redirect",(r,n)->
            direct.put(r.getObject(1,UUID.class),r.getObject(2,UUID.class)));
        return direct;
    }

    /** Follow {@code redirects} to the canonical id, with {@link #canonical(UUID)}'s cycle guard. */
    public static UUID canonical(UUID id, Map<UUID,UUID> redirects) {
        for(int n=0;n<100;n++) {
            var target=redirects.get(id);
            if(target==null) return id;
            id=target;
        }
        throw new FrameworkException("Contact redirect cycle");
    }

    /**
     * Which of these customers the principal may read, answered without a query per customer.
     *
     * <p>The catalog-wide check is asked once rather than per id, the redirect table is read once,
     * and the host's own per-record callback is asked once per <em>distinct</em> customer — a list
     * of conversations usually names the same couple several times.</p>
     */
    public Set<UUID> readable(Collection<UUID> ids, Principal principal) {
        if(ids.isEmpty() || !access.canRead(principal,"catalog",catalogName())) return Set.of();
        var redirects=redirects();
        var canonicalIds=new java.util.LinkedHashSet<UUID>();
        for(UUID id:ids) if(id!=null) canonicalIds.add(canonical(id,redirects));
        // The record policy narrows in one query for the whole page.
        var scoped=inRecordScope(canonicalIds,principal);
        var allowed=new java.util.HashSet<UUID>();
        var decided=new java.util.HashMap<UUID,Boolean>();
        for(UUID id:ids) {
            if(id==null) continue;
            if(decided.computeIfAbsent(canonical(id,redirects),canonicalId->
                    scoped.contains(canonicalId) && binding.catalog().canRead(canonicalId,principal))) allowed.add(id);
        }
        return allowed;
    }
    public void requireRead(UUID id, Principal principal) {
        if(!canRead(id,principal))throw new AccessDeniedException("Customer access denied");
    }
    public boolean canWrite(UUID id, Principal principal) {
        return canRead(id,principal) && access.canWrite(principal,"catalog",catalogName());
    }
    public record Contact(String catalogName,Map<String,Object> fields,List<ContactIdentity> identities,List<Conversation> conversations,boolean canWrite) {}
    public Contact get(UUID id,Principal principal) {
        id=canonical(id);requireRead(id,principal);
        return new Contact(catalogName(),binding.catalog().fields(id),identities.findByCustomerAndDeletionMarkFalse(id),
                conversations.findByCustomerAndDeletionMarkFalse(id),canWrite(id,principal));
    }
    /** What a list row needs of a contact: a name to show, a reference to open, and a face. */
    public record Summary(String catalogName,UUID id,Map<String,Object> fields,String avatarUrl) {}

    /**
     * Contacts for a page of rows, in a handful of queries rather than a handful per row.
     *
     * <p>{@link #get} answers everything about one contact — its identities, its conversations, and
     * whether the principal may write to it — which is right for a contact panel and ruinous for a
     * list. Rendering twenty-five inbox rows through it meant seven queries each, one of them
     * loading every conversation the customer has, to print a name and an avatar.
     *
     * <p>So this reads only what a row shows: readability once for the whole page, the redirect
     * table once, each distinct contact's fields once, and every identity in a single query — then
     * only for the contacts whose own record carries no avatar.</p>
     */
    public Map<UUID,Summary> summaries(Collection<UUID> ids,Principal principal) {
        var wanted=ids.stream().filter(java.util.Objects::nonNull).distinct().toList();
        if(wanted.isEmpty()) return Map.of();
        var allowed=readable(wanted,principal);
        var redirects=redirects();
        var resolved=new java.util.LinkedHashMap<UUID,UUID>();
        for(UUID id:wanted) if(allowed.contains(id)) resolved.put(id,canonical(id,redirects));

        var fields=new java.util.HashMap<UUID,Map<String,Object>>();
        for(UUID canonicalId:new java.util.LinkedHashSet<>(resolved.values()))
            fields.put(canonicalId,binding.catalog().fields(canonicalId));

        // Only the contacts whose own record has no avatar need their channel identities consulted.
        var needFace=resolved.values().stream().distinct()
            .filter(canonicalId->Objects.toString(fields.get(canonicalId).get("avatarUrl"),"").isBlank()).toList();
        var faces=new java.util.HashMap<UUID,String>();
        if(!needFace.isEmpty()) {
            for(var identity:identities.findByCustomerInAndDeletionMarkFalse(needFace)) {
                if(identity.getAvatarUrl()==null||identity.getAvatarUrl().isBlank()) continue;
                faces.putIfAbsent(identity.getCustomer(),identity.getAvatarUrl());
            }
        }

        var summaries=new java.util.LinkedHashMap<UUID,Summary>();
        resolved.forEach((id,canonicalId)->{
            var own=fields.get(canonicalId);
            String avatar=Objects.toString(own.get("avatarUrl"),"");
            if(avatar.isBlank()) avatar=faces.getOrDefault(canonicalId,"");
            summaries.put(id,new Summary(catalogName(),canonicalId,own,avatar));
        });
        return summaries;
    }

    public Map<String,Object> fields(UUID id,Principal principal) {
        requireRead(id,principal);return binding.catalog().fields(canonical(id));
    }
    /** Provider identity lookup runs before the host callback; email/name never silently merge people. */
    @Transactional public UUID resolveIncoming(CrmCustomerBinding.IncomingContact incoming) {
        workspace.lock();
        UUID key=identityId(incoming.channel(),incoming.connectionKey(),incoming.externalId());
        var existing=identities.findActiveById(key);
        if(existing.isPresent()) {
            UUID id=canonical(existing.get().getCustomer());binding.catalog().require(id);return id;
        }
        UUID id=binding.resolve(incoming).id();
        link(id,incoming.channel(),incoming.connectionKey(),incoming.externalId(),incoming.externalId(),!Channel.EMAIL.equals(incoming.channel()) && !Channel.PHONE.equals(incoming.channel()));
        return id;
    }
    @Transactional public ContactIdentity link(UUID customer,String channel,String connection,String externalId,String address,boolean verified) {
        workspace.lock();customer=canonical(customer);binding.catalog().require(customer);
        UUID id=identityId(channel,connection,externalId);
        externalId=normalize(channel,externalId);
        ContactIdentity identity=identities.findById(id).orElse(null);
        if(identity!=null) {
            if(identity.isDeletionMark() || !canonical(identity.getCustomer()).equals(customer))
                throw new OperationRejectedException("This identity belongs to another contact; use the host's consolidation action");
            return identity;
        }
        identity=new ContactIdentity();identity.setId(id);identity.setDescription(address==null?externalId:address);
        identity.setCustomer(customer);identity.setChannel(channel);identity.setConnectionKey(connection);
        identity.setExternalId(externalId);identity.setAddress(address);identity.setVerified(verified);
        return identities.save(identity);
    }
    @Transactional public void setIdentityAvatar(UUID id,String url) {
        var identity=identities.findActiveById(id).orElseThrow();
        if(!Objects.equals(identity.getAvatarUrl(),url)){identity.setAvatarUrl(url);identities.save(identity);}
    }
    private static UUID identityId(String channel,String connection,String externalId) {
        if(channel==null || connection==null || connection.isBlank() || connection.length()>200)
            throw new OperationRejectedException("String and connection are required");
        return UUID.nameUUIDFromBytes((channel+"\n"+connection+"\n"+normalize(channel,externalId)).getBytes(StandardCharsets.UTF_8));
    }
    private static String normalize(String channel,String externalId) {
        if(externalId==null||externalId.isBlank()||externalId.length()>240)throw new OperationRejectedException("Identity is required (max 240)");
        String value=externalId.trim();
        if(Channel.EMAIL.equals(channel)) {
            value=value.toLowerCase(Locale.ROOT);
            if(!value.matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+"))throw new OperationRejectedException("Invalid email");
        }
        if(Channel.PHONE.equals(channel)) {
            value=value.replaceAll("[ ()-]","");
            if(!value.matches("\\+[1-9][0-9]{6,14}"))throw new OperationRejectedException("Use an international phone number starting with +");
        }
        return value;
    }

    /**
     * Join a host-owned consolidation transaction. The host authorizes, audits and reverses its
     * business merge; this command moves only CRM links, preserving each conversation's routing.
     * Call before the host soft-deletes the source. No HTTP merge command is installed by CRM.
     */
    @Transactional public void transferLinks(UUID source,UUID target) {
        workspace.lock();
        if(source.equals(target)||!source.equals(canonical(source))||!target.equals(canonical(target)))
            throw new OperationRejectedException("Choose two distinct canonical customers");
        binding.catalog().require(source);binding.catalog().require(target);
        conversations.findByCustomerAndDeletionMarkFalse(source).forEach(c->{c.setCustomer(target);conversations.save(c);});
        identities.findByCustomerAndDeletionMarkFalse(source).forEach(i->{i.setCustomer(target);identities.save(i);});
        jdbc.update("INSERT INTO onno_crm_customer_redirect(source,target) VALUES (?,?)",source,target);
    }
}
