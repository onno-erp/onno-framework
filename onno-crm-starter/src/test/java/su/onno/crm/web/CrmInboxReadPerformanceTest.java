package su.onno.crm.web;

import java.security.Principal;
import java.util.*;
import org.junit.jupiter.api.*;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.util.LinkedMultiValueMap;
import su.onno.crm.domain.Conversation;
import su.onno.crm.service.*;
import su.onno.metadata.CatalogDescriptor;
import su.onno.web.*;
import su.onno.service.*;
import su.onno.web.comments.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class CrmInboxReadPerformanceTest {
    final Principal principal=()->"reader";
    final CrmInboxWorkspaceService workspaces=mock(CrmInboxWorkspaceService.class);
    final CatalogQueryService catalogs=mock(CatalogQueryService.class);
    final CrmContactService contacts=mock(CrmContactService.class);
    final List<Conversation> members=new ArrayList<>();
    final Map<UUID,String> names=new HashMap<>();
    final WebProperties webProperties = new WebProperties();
    CrmInboxWorkspaceController controller;
    @Test void readOnlyKeepsDetailsButSuppressesWritesForWorkspaceWriters() {
        var workspace = workspaces.requireWorkspace("support", principal, false);
        when(workspaces.available(principal)).thenReturn(List.of(workspace));
        when(workspaces.permitted(workspace, principal, true)).thenReturn(true);
        var actions = CrmWorkspaceService.ACTIONS;
        when(workspaces.config(workspace)).thenReturn(new CrmWorkspaceService.Config(actions, List.of()));
        for (boolean readOnly : List.of(true, false)) {
            webProperties.setReadOnly(readOnly);
            var summary = (Map<?, ?>) ((List<?>) controller.list(null, principal)).getFirst();
            assertThat(summary.get("canWrite")).isEqualTo(!readOnly);
            var feed = (Map<?, ?>) controller.read("support", "", new LinkedMultiValueMap<>(), principal);
            assertThat(feed.get("canWrite")).isEqualTo(!readOnly);
            assertThat(feed.get("readOnly")).isEqualTo(readOnly);
            var config = (CrmWorkspaceService.Config) feed.get("config");
            assertThat(config.actions()).isEqualTo(readOnly ? Set.of("details") : actions);
        }
    }

    @BeforeEach void setup() {
        var workspace=new CrmInboxWorkspace("support","Support",Set.of("READER"),c->true);
        when(workspaces.requireWorkspace("support",principal,false)).thenReturn(workspace);
        when(workspaces.members(workspace)).thenReturn(members);
        when(workspaces.canAccess(any(),eq(principal),eq(false))).thenReturn(true);
        // The controller filters the page as a batch now. The stub mirrors the real rule — which is
        // per-row canAccess, proven equivalent in CrmInboxBatchAccessTest — so each test below keeps
        // steering this through its own canAccess stubbing.
        when(workspaces.accessible(anyList(),eq(principal),eq(false))).thenAnswer(invocation -> {
            List<Conversation> candidates=invocation.getArgument(0);
            return candidates.stream().filter(c->workspaces.canAccess(c,principal,false)).toList();
        });
        when(workspaces.config(workspace)).thenReturn(new CrmWorkspaceService.Config(Set.of(),List.of()));
        var descriptor=new su.onno.metadata.MetadataScanner(new su.onno.metadata.DefaultNamingStrategy()).scan(Conversation.class);
        when(catalogs.forClass(Conversation.class)).thenReturn(descriptor);
        when(catalogs.get(any(),eq(descriptor),any())).thenReturn(Map.of());
        var views=mock(DefaultListViews.class);
        when(views.catalogList(descriptor)).thenReturn(new DefaultListView("Inbox",List.of(),List.of(),50));
        controller=new CrmInboxWorkspaceController(workspaces,catalogs,mock(CurrentUserResolver.class),mock(CommentService.class),
            mock(CommentAuthorAvatars.class),mock(AccessSubjectResolver.class),contacts,new org.springframework.beans.factory.support.StaticListableBeanFactory().getBeanProvider(org.springframework.core.ResolvableType.forClassWithGenerics(CrmAgentBinding.class, org.springframework.core.ResolvableType.forClass(Object.class))),su.onno.crm.TestBindings.withGrants(mock(AccessService.class)));
        var dataSource=new org.h2.jdbcx.JdbcDataSource();dataSource.setURL("jdbc:h2:mem:"+UUID.randomUUID()+";DB_CLOSE_DELAY=-1");
        var metadata=new su.onno.metadata.MetadataRegistry();var scanner=new su.onno.metadata.MetadataScanner(new su.onno.metadata.DefaultNamingStrategy());
        metadata.registerCatalog(scanner.scan(Conversation.class));metadata.registerCatalog(scanner.scan(su.onno.crm.domain.ConversationMessage.class));
        var feeds=spy(new CrmFeedQuery(org.jdbi.v3.core.Jdbi.create(dataSource),mock(su.onno.crm.repository.ConversationRepository.class),metadata));
        doAnswer(i->{java.util.function.Consumer<List<Conversation>> consume = i.getArgument(1); consume.accept(members);return null;})
            .when(feeds).scan(any(),any());
        ReflectionTestUtils.setField(controller,"feeds",feeds);
        ReflectionTestUtils.setField(controller,"webProperties",webProperties);
        when(workspaces.requireConversation(eq("support"),any(UUID.class),eq(principal),eq(false)))
            .thenAnswer(i->members.stream().filter(c->Objects.equals(c.getId(),i.getArgument(1))).findFirst().orElseThrow());
        ReflectionTestUtils.setField(controller,"listViews",views);
        ReflectionTestUtils.setField(controller,"states",CrmStateConfiguration.empty());
        var priorities=mock(CrmPriorityBinding.class);when(priorities.choices()).thenReturn(CrmStateConfiguration.empty());
        ReflectionTestUtils.setField(controller,"priorities",priorities);
        for(int i=0;i<100;i++) {
            var c=new Conversation();c.setId(UUID.randomUUID());c.setCustomer(UUID.randomUUID());
            c.setDescription("chat-"+i);c.setChannel(i%2==0?"WILDBERRIES":"TELEGRAM");c.setUnreadCount(i);members.add(c);
            when(contacts.get(c.getCustomer(),principal)).thenReturn(new CrmContactService.Contact("Customers",
                Map.of("id",c.getCustomer().toString(),"description","customer-"+i),List.of(),List.of(),false));
            names.put(c.getCustomer(),"customer-"+i);
        }
        // Rows are decorated from the page-wide lookup now; it answers for whatever it is handed.
        when(contacts.summaries(anyCollection(),eq(principal))).thenAnswer(invocation -> {
            Collection<UUID> asked=invocation.getArgument(0);
            var answer=new LinkedHashMap<UUID,CrmContactService.Summary>();
            for(UUID id:asked)
                answer.put(id,new CrmContactService.Summary("Customers",id,
                    Map.of("id",id.toString(),"description",names.getOrDefault(id,"customer-?")),""));
            return answer;
        });
    }
    /** Every customer the controller asked about, across however many batches it used. */
    private Set<UUID> resolvedCustomers() {
        ArgumentCaptor<Collection<UUID>> captor=ArgumentCaptor.captor();
        verify(contacts,atLeastOnce()).summaries(captor.capture(),eq(principal));
        var asked=new LinkedHashSet<UUID>();
        for(Collection<UUID> batch:captor.getAllValues()) asked.addAll(batch);
        return asked;
    }

    @Test void decoratesOnlyTheAuthorizedFilteredSortedPage() {
        when(workspaces.canAccess(members.get(98),principal,false)).thenReturn(false);
        var params=new LinkedMultiValueMap<String,String>();params.set("count","exact");params.set("limit","2");params.set("count","exact");
        params.set("eq","channel,WILDBERRIES");params.set("sort","unreadCount");params.set("dir","desc");
        var result=(Map<?,?>)controller.read("support","",params,principal);
        assertThat(result.get("total")).isEqualTo(49L);
        assertThat(result.get("nextCursor")).isNotNull().isNotEqualTo("3");
        var rows=(List<?>)result.get("rows");
        assertThat(rows).extracting(r->(UUID)((Map<?,?>)r).get("id")).containsExactly(members.get(96).getId(),members.get(94).getId());
        verify(catalogs,times(2)).get(any(),any(),any());
        assertThat(resolvedCustomers())
            .containsExactlyInAnyOrder(members.get(96).getCustomer(),members.get(94).getCustomer())
            .doesNotContain(members.get(98).getCustomer());
    }
    @Test void liveReadPatchReturnsOnlyRequestedAuthorizedConversation() {
        var params=new LinkedMultiValueMap<String,String>();params.set("count","exact");
        params.set("ids",Objects.requireNonNull(members.get(75).getId()).toString());
        var result=(Map<?,?>)controller.read("support","",params,principal);
        var rows=(List<?>)result.get("rows");
        assertThat(rows).extracting(r->(UUID)((Map<?,?>)r).get("id")).containsExactly(members.get(75).getId());
        assertThat(result.get("total")).isEqualTo(1L);
        assertThat(resolvedCustomers()).containsExactly(members.get(75).getCustomer());
    }
    @Test void requestedIdsCannotExposeForeignOrUnauthorizedConversations() {
        when(workspaces.canAccess(members.get(75),principal,false)).thenReturn(false);
        var params=new LinkedMultiValueMap<String,String>();params.set("count","exact");
        params.set("ids",members.get(75).getId()+","+UUID.randomUUID());
        var result=(Map<?,?>)controller.read("support","",params,principal);
        assertThat((List<?>)result.get("rows")).isEmpty();
        assertThat(result.get("total")).isEqualTo(0L);
        verifyNoInteractions(contacts);
    }
    @Test void rejectsMalformedPatchIds() {
        var params=new LinkedMultiValueMap<String,String>();params.set("count","exact");params.set("ids","invalid");
        assertThatThrownBy(()->controller.read("support","",params,principal))
            .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
    }
    @Test void customerNameSearchStillResolvesNamesBeforePaging() {
        var params=new LinkedMultiValueMap<String,String>();params.set("count","exact");params.set("limit","1");
        var result=(Map<?,?>)controller.read("support","customer-99",params,principal);
        assertThat(result.get("total")).isEqualTo(1L);
        var rows=(List<?>)result.get("rows");
        assertThat(((Map<?,?>)rows.getFirst()).get("id")).isEqualTo(members.get(99).getId());
    }
    @Test void emptyPageDoesNotResolveCustomerDetails() {
        var params=new LinkedMultiValueMap<String,String>();params.set("count","exact");params.set("count","exact");
        params.set("ids", UUID.randomUUID().toString());
        var result=(Map<?,?>)controller.read("support","",params,principal);
        assertThat((List<?>)result.get("rows")).isEmpty();
        assertThat(result.get("total")).isEqualTo(0L);
        verify(contacts,never()).get(any(),any());verify(catalogs,never()).get(any(),any(),any());
    }
}
