package su.onno.auth;

import su.onno.types.InfrastructureTime;
import java.time.Clock;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import su.onno.auth.spi.AuthMethodsProvider;
import su.onno.auth.spi.AuthPathsContributor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.security.servlet.SecurityAutoConfiguration;
import org.springframework.boot.autoconfigure.security.servlet.UserDetailsServiceAutoConfiguration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.boot.web.servlet.server.AbstractServletWebServerFactory;
import org.springframework.boot.web.servlet.server.ConfigurableServletWebServerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.boot.autoconfigure.condition.AnyNestedCondition;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import su.onno.auth.users.AccountRememberMeServices;
import su.onno.auth.users.AccountSessionGuardFilter;
import su.onno.auth.spi.LoginMethod;
import su.onno.auth.users.AccountUserDetailsService;
import su.onno.auth.users.JdbcUserStore;
import su.onno.auth.users.PasswordPolicy;
import su.onno.auth.users.UserAccounts;
import su.onno.auth.users.UserAccountsBootstrap;
import su.onno.auth.users.UserAccountsController;
import su.onno.auth.users.UserStore;
import javax.sql.DataSource;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.annotation.web.configurers.HeadersConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.DeferredSecurityContext;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserRequest;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserService;
import org.springframework.security.oauth2.client.oidc.web.logout.OidcClientInitiatedLogoutSuccessHandler;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.userinfo.OAuth2UserService;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.oauth2.server.resource.web.BearerTokenAuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.security.web.authentication.www.BasicAuthenticationFilter;
import org.springframework.security.web.authentication.rememberme.TokenBasedRememberMeServices;
import org.springframework.security.web.context.DelegatingSecurityContextRepository;
import org.springframework.security.web.context.HttpRequestResponseHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.RequestAttributeSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.util.matcher.AntPathRequestMatcher;

import java.io.IOException;
import java.util.Base64;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Auto-configures authentication for an Onno application. The active backend is chosen by
 * {@code onno.auth.mode} (see {@link OnnoAuthProperties.Mode}); exactly one of the nested
 * configurations below contributes a {@link SecurityFilterChain}. All three keep the same
 * authorization model — {@code /api/**} requires authentication, everything else (the SPA shell)
 * is public — so swapping modes never changes which routes are protected.
 */
@AutoConfiguration(before = {SecurityAutoConfiguration.class, UserDetailsServiceAutoConfiguration.class})
@EnableConfigurationProperties(OnnoAuthProperties.class)
@ConditionalOnProperty(prefix = "onno.auth", name = "enabled", havingValue = "true", matchIfMissing = true)
public class OnnoAuthAutoConfiguration {

    private static final org.slf4j.Logger log =
            org.slf4j.LoggerFactory.getLogger(OnnoAuthAutoConfiguration.class);

    /** Fixed non-secret key used only when {@code allow-ephemeral-key=true} (single-node/dev). */
    private static final String EPHEMERAL_REMEMBER_ME_KEY = "onno-dev-ephemeral-remember-me-key";

    /**
     * The {@code /api/auth/me} + login/logout controller, wired in every mode. Password login is
     * only honoured when an {@link AuthenticationManager} is present (in-memory mode); in OIDC and
     * resource-server modes that endpoint reports back that interactive password login is disabled.
     */
    @Bean
    AuthApiController onnoAuthApiController(ObjectProvider<AuthenticationManager> authenticationManager,
                                            ObjectProvider<TokenBasedRememberMeServices> rememberMeServices,
                                            ObjectProvider<UserAccounts> userAccounts,
                                            ObjectProvider<UserDetailsService> userDetailsService,
                                            ObjectProvider<LoginMethod> loginMethods,
                                            OnnoAuthProperties properties) {
        // Application login methods resolve their user through the local account store, so they are
        // offered only in the password modes (where an AuthenticationManager exists).
        AuthenticationManager manager = authenticationManager.getIfAvailable();
        return new AuthApiController(manager, rememberMeServices.getIfAvailable(), properties,
                userAccounts.getIfAvailable(), manager == null ? null : userDetailsService.getIfAvailable(),
                loginMethods.orderedStream().toList());
    }

    /**
     * Describes the available login methods (mode, password, SSO providers, logout URL) for any
     * consumer that renders a server-driven login screen — chiefly the UI module, which depends on
     * the {@code su.onno.auth.spi} contract in {@code onno-framework} but not on this module.
     */
    @Bean
    @ConditionalOnMissingBean(AuthMethodsProvider.class)
    AuthMethodsProvider onnoAuthMethodsProvider(
            OnnoAuthProperties properties,
            ObjectProvider<ClientRegistrationRepository> clientRegistrations) {
        return new OnnoAuthMethodsProvider(properties, clientRegistrations);
    }

    /**
     * Applies {@code onno.auth.session.timeout} to the servlet container, overriding Spring Boot's
     * 30-minute default so the cookie-based modes get a working-day idle window that slides on each
     * request. Inert in resource-server mode, which never creates a session. To use a different
     * value, set {@code onno.auth.session.timeout} (this customizer is the source of truth — it
     * runs after, and so wins over, {@code server.servlet.session.timeout}).
     */
    @Bean
    WebServerFactoryCustomizer<ConfigurableServletWebServerFactory> onnoSessionTimeoutCustomizer(
            OnnoAuthProperties properties) {
        return factory -> {
            java.time.Duration timeout = properties.getSession().getTimeout();
            // Mutate only the timeout on the existing Session so any other server.servlet.session.*
            // configuration (cookie name, SameSite, …) is preserved. getSession() lives on the
            // concrete servlet factory, not the ConfigurableServletWebServerFactory interface.
            if (timeout != null && !timeout.isZero() && !timeout.isNegative()
                    && factory instanceof AbstractServletWebServerFactory servletFactory) {
                servletFactory.getSession().setTimeout(timeout);
            }
        };
    }

    @Bean
    OnnoAuthPaths onnoAuthPaths(OnnoAuthProperties properties, ObjectProvider<AuthPathsContributor> contributors) {
        return OnnoAuthPaths.resolve(properties, contributors.orderedStream().toList());
    }

    private static void applyApiAuthorization(HttpSecurity http, OnnoAuthPaths paths) throws Exception {
        String[] publicPaths = paths.publicPaths().toArray(String[]::new);
        http.authorizeHttpRequests(auth -> auth
                .requestMatchers(publicPaths).permitAll()
                .requestMatchers("/api/**").authenticated()
                .anyRequest().permitAll());
    }

    private static void applyEmbeddingPolicy(HttpSecurity http, OnnoAuthProperties properties) throws Exception {
        List<String> sources = properties.getEmbedding().getFrameAncestors().stream()
                .map(String::trim)
                .filter(source -> !source.isEmpty())
                .toList();
        if (sources.isEmpty()) {
            return;
        }
        if (sources.stream().anyMatch(source -> source.indexOf('\r') >= 0 || source.indexOf('\n') >= 0)) {
            throw new IllegalStateException("onno.auth.embedding.frame-ancestors must not contain newlines");
        }
        String directive = "frame-ancestors " + String.join(" ", sources);
        http.headers(headers -> headers
                .frameOptions(HeadersConfigurer.FrameOptionsConfig::disable)
                .contentSecurityPolicy(csp -> csp.policyDirectives(directive)));
    }

    private static CookieCsrfTokenRepository csrfTokenRepository(OnnoAuthProperties properties) {
        CookieCsrfTokenRepository repository = CookieCsrfTokenRepository.withHttpOnlyFalse();
        if (properties.getEmbedding().isCrossSiteCookies()) {
            repository.setCookieCustomizer(cookie -> cookie.sameSite("None").secure(true));
        }
        return repository;
    }

    // ----------------------------------------------------------------------------------------
    // Password modes: in-memory (default; accounts from onno.auth.users) and database (accounts
    // in the application database). Same session-cookie chain; only the account source differs.
    // ----------------------------------------------------------------------------------------

    /** Matches {@code onno.auth.mode} = {@code in-memory} (or unset) or {@code database}. */
    static final class PasswordLoginCondition extends AnyNestedCondition {

        PasswordLoginCondition() {
            super(ConfigurationPhase.REGISTER_BEAN);
        }

        @ConditionalOnProperty(prefix = "onno.auth", name = "mode", havingValue = "in-memory", matchIfMissing = true)
        static class InMemory {
        }

        @ConditionalOnProperty(prefix = "onno.auth", name = "mode", havingValue = "database")
        static class Database {
        }
    }

    /**
     * {@code onno.auth.mode=database}: the account store, the management service and its HTTP
     * surface, and first-boot seeding from {@code onno.auth.users}.
     */
    @Configuration(proxyBeanMethods = false)
    @ConditionalOnProperty(prefix = "onno.auth", name = "mode", havingValue = "database")
    static class DatabaseAccountsConfiguration {

        @Bean
        @ConditionalOnMissingBean(UserStore.class)
        UserStore onnoUserStore(DataSource dataSource) {
            return new JdbcUserStore(dataSource);
        }

        @Bean
        @ConditionalOnMissingBean
        UserAccounts onnoUserAccounts(UserStore store, PasswordEncoder passwordEncoder, OnnoAuthProperties properties,
                                      org.springframework.beans.factory.ObjectProvider<su.onno.access.RoleGrants> grants, org.springframework.beans.factory.ObjectProvider<Clock> clocks) {
            return new UserAccounts(store, passwordEncoder,
                    new PasswordPolicy(properties.getDatabase().getPasswordMinLength()),
                    grants.getIfAvailable(su.onno.access.RoleGrants::open),
                    clocks.getIfAvailable(() -> InfrastructureTime.SYSTEM_CLOCK));
        }

        @Bean
        UserAccountsBootstrap onnoUserAccountsBootstrap(UserAccounts accounts, OnnoAuthProperties properties) {
            return new UserAccountsBootstrap(accounts, properties);
        }

        @Bean
        @ConditionalOnMissingBean(UserDetailsService.class)
        UserDetailsService onnoUserDetailsService(UserStore store) {
            return new AccountUserDetailsService(store);
        }

        @Bean
        UserAccountsController onnoUserAccountsController(UserAccounts accounts,
                                                          UserDetailsService userDetailsService,
                                                          ObjectProvider<TokenBasedRememberMeServices> rememberMe) {
            return new UserAccountsController(accounts, userDetailsService, rememberMe.getIfAvailable());
        }
    }

    @Configuration(proxyBeanMethods = false)
    @Conditional(PasswordLoginCondition.class)
    static class InMemoryAuthConfiguration {

        @Bean
        @ConditionalOnMissingBean
        PasswordEncoder onnoPasswordEncoder() {
            return new BCryptPasswordEncoder();
        }

        @Bean
        @ConditionalOnMissingBean
        @ConditionalOnProperty(prefix = "onno.auth", name = "mode", havingValue = "in-memory", matchIfMissing = true)
        UserDetailsService onnoUserDetailsService(OnnoAuthProperties properties, PasswordEncoder passwordEncoder) {
            return new ConfiguredInMemoryUsers(properties, passwordEncoder);
        }

        @Bean
        @ConditionalOnMissingBean
        AuthenticationManager onnoAuthenticationManager(UserDetailsService userDetailsService,
                                                        PasswordEncoder passwordEncoder) {
            DaoAuthenticationProvider provider = new DaoAuthenticationProvider();
            provider.setUserDetailsService(userDetailsService);
            provider.setPasswordEncoder(passwordEncoder);
            return provider::authenticate;
        }

        /**
         * Persistent remember-me for in-memory mode. Issues a signed cookie on login (the
         * {@link AuthApiController} calls {@code loginSuccess}) and re-authenticates from it after
         * the session has expired, so an idle-past-timeout or reopened-browser tab is signed back
         * in silently instead of bouncing to the login screen. {@code alwaysRemember} is on because
         * the JSON login carries no form parameter to opt in per-request — the controller decides
         * whether to remember from the request body and only then issues the cookie.
         */
        @Bean
        @ConditionalOnMissingBean(TokenBasedRememberMeServices.class)
        @ConditionalOnProperty(prefix = "onno.auth.session.remember-me", name = "enabled",
                havingValue = "true", matchIfMissing = true)
        TokenBasedRememberMeServices onnoRememberMeServices(UserDetailsService userDetailsService,
                                                            OnnoAuthProperties properties,
                                                            ObjectProvider<UserStore> userStore) {
            OnnoAuthProperties.RememberMe config = properties.getSession().getRememberMe();
            String key = config.getKey();
            boolean configuredKey = key != null && !key.isBlank();
            if (!configuredKey) {
                if (!config.isAllowEphemeralKey()) {
                    throw new IllegalStateException(
                            "onno.auth.session.remember-me.key must be set: a blank key makes the "
                                    + "framework sign remember-me cookies with a per-node secret that other "
                                    + "nodes reject, breaking login under a load balancer. Set a stable "
                                    + "secret, or set onno.auth.session.remember-me.allow-ephemeral-key=true "
                                    + "for single-node/dev, or disable remember-me with "
                                    + "onno.auth.session.remember-me.enabled=false.");
                }
                // Single-node/dev opt-in; the built-in key is public.
                key = EPHEMERAL_REMEMBER_ME_KEY;
                log.warn("onno.auth.session.remember-me.key is not set; using a built-in non-secret dev "
                        + "key (allow-ephemeral-key=true). Set a stable secret for production.");
            }
            // Database mode binds the cookie to the account's security stamp, so "sign out
            // everywhere", a disable or a role change also voids outstanding remember-me cookies.
            UserStore store = userStore.getIfAvailable();
            TokenBasedRememberMeServices services;
            if (store != null) {
                services = new AccountRememberMeServices(key, userDetailsService, store);
            } else if (configuredKey && userDetailsService instanceof ConfiguredInMemoryUsers users) {
                services = new TokenBasedRememberMeServices(key, users,
                        TokenBasedRememberMeServices.RememberMeTokenAlgorithm.SHA256) {
                    @Override
                    protected String makeTokenSignature(long expires, String username, String password,
                                                        RememberMeTokenAlgorithm algorithm) {
                        return super.makeTokenSignature(expires, username, users.signingCredential(username, password), algorithm);
                    }
                };
            } else {
                services = new TokenBasedRememberMeServices(
                        key, userDetailsService, TokenBasedRememberMeServices.RememberMeTokenAlgorithm.SHA256);
            }
            services.setTokenValiditySeconds((int) config.getValidity().toSeconds());
            services.setAlwaysRemember(true);
            return services;
        }

        @Bean
        @ConditionalOnMissingBean(SecurityFilterChain.class)
        SecurityFilterChain onnoSecurityFilterChain(HttpSecurity http, OnnoAuthProperties properties,
                                                    OnnoAuthPaths paths,
                                                    ObjectProvider<TokenBasedRememberMeServices> rememberMe,
                                                    UserDetailsService userDetailsService,
                                                    ObjectProvider<UserStore> userStore)
                throws Exception {
            CsrfTokenRequestAttributeHandler csrfHandler = new CsrfTokenRequestAttributeHandler();
            csrfHandler.setCsrfRequestAttributeName(null);

            applyApiAuthorization(http, paths);
            // Honour the remember-me cookie: its filter/provider re-authenticate a request whose
            // session has lapsed. The provider's key must match the one the cookie was signed with.
            TokenBasedRememberMeServices rms = rememberMe.getIfAvailable();
            if (rms != null) {
                http.rememberMe(rm -> rm.rememberMeServices(rms).key(rms.getKey()));
            }

            // Reconstruct Spring's default (request-attribute + HTTP-session) context repository, but skip the
            // save once the response is committed — e.g. the /api/events SSE stream flushes its headers, then
            // the remember-me filter tries to persist the re-authenticated context, which would have to create
            // a session (Set-Cookie) on an already-committed response. See the wrapper below.
            SecurityContextRepository contextRepository = new ResponseCommittedAwareSecurityContextRepository(
                    new DelegatingSecurityContextRepository(
                            new RequestAttributeSecurityContextRepository(),
                            new HttpSessionSecurityContextRepository()));

            String demoUsername = properties.getDemo().getAutoLoginUsername();
            if (demoUsername != null && !demoUsername.isBlank()) {
                http.addFilterBefore(new DemoAutoLoginFilter(demoUsername.trim(), userDetailsService,
                        contextRepository), AnonymousAuthenticationFilter.class);
            }
            applyEmbeddingPolicy(http, properties);

            // Database mode: re-check the account on each request so disabling it, resetting its
            // password or "sign out everywhere" ends live sessions, and a pending password change
            // confines the session to the change-password screen.
            UserStore store = userStore.getIfAvailable();
            if (store != null) {
                http.addFilterBefore(new AccountSessionGuardFilter(store, rms,
                        paths.publicPaths()), AuthorizationFilter.class);
            }

            return http
                    .securityContext(sc -> sc.securityContextRepository(contextRepository))
                    .sessionManagement(session -> session
                            .sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED))
                    .csrf(csrf -> csrf
                            .csrfTokenRepository(csrfTokenRepository(properties))
                            .csrfTokenRequestHandler(csrfHandler)
                            .ignoringRequestMatchers(paths.csrfIgnoredPaths().toArray(String[]::new)))
                    .addFilterAfter(new CsrfCookieFilter(), BasicAuthenticationFilter.class)
                    .exceptionHandling(ex -> ex.accessDeniedHandler(new JsonAccessDeniedHandler()).authenticationEntryPoint(new JsonAuthenticationEntryPoint()))
                    .formLogin(AbstractHttpConfigurer::disable)
                    .httpBasic(AbstractHttpConfigurer::disable)
                    .logout(AbstractHttpConfigurer::disable)
                    .build();
        }

        /**
         * Wraps a {@link SecurityContextRepository} so a save is skipped once the HTTP response is committed.
         * The {@code /api/events} SSE stream commits its headers immediately; the remember-me filter then
         * tries to persist the re-authenticated context, which would create a session (needing a Set-Cookie)
         * on an already-committed response — Tomcat rejects that with "Cannot create a session after the
         * response has been committed". The context is still set for the in-flight request; it just isn't
         * persisted from this committed response, and the next ordinary request re-establishes the session.
         */
        static final class ResponseCommittedAwareSecurityContextRepository implements SecurityContextRepository {

            private final SecurityContextRepository delegate;

            ResponseCommittedAwareSecurityContextRepository(SecurityContextRepository delegate) {
                this.delegate = delegate;
            }

            @Override
            @SuppressWarnings("deprecation")
            public SecurityContext loadContext(HttpRequestResponseHolder requestResponseHolder) {
                return delegate.loadContext(requestResponseHolder);
            }

            @Override
            public DeferredSecurityContext loadDeferredContext(HttpServletRequest request) {
                return delegate.loadDeferredContext(request);
            }

            @Override
            public boolean containsContext(HttpServletRequest request) {
                return delegate.containsContext(request);
            }

            @Override
            public void saveContext(SecurityContext context, HttpServletRequest request, HttpServletResponse response) {
                if (response.isCommitted()) {
                    return;
                }
                delegate.saveContext(context, request, response);
            }
        }
    }

    // ----------------------------------------------------------------------------------------
    // Mode: oidc — server-side OpenID Connect authorization-code login (Keycloak), session cookie.
    // ----------------------------------------------------------------------------------------

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass(ClientRegistration.class)
    @ConditionalOnProperty(prefix = "onno.auth", name = "mode", havingValue = "oidc")
    static class OidcLoginAuthConfiguration {

        @Bean
        @ConditionalOnMissingBean(SecurityFilterChain.class)
        SecurityFilterChain onnoOidcSecurityFilterChain(HttpSecurity http,
                                                        OnnoAuthProperties properties,
                                                        OnnoAuthPaths paths,
                                                        ClientRegistrationRepository clientRegistrations)
                throws Exception {
            CsrfTokenRequestAttributeHandler csrfHandler = new CsrfTokenRequestAttributeHandler();
            csrfHandler.setCsrfRequestAttributeName(null);

            OnnoAuthProperties.ResolvedOidc oidc = properties.getOidc().resolved();
            applyApiAuthorization(http, paths);
            applyEmbeddingPolicy(http, properties);
            return http
                    .sessionManagement(session -> session
                            .sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED))
                    .csrf(csrf -> csrf
                            .csrfTokenRepository(csrfTokenRepository(properties))
                            .csrfTokenRequestHandler(csrfHandler)
                            .ignoringRequestMatchers(paths.csrfIgnoredPaths().toArray(String[]::new)))
                    .addFilterAfter(new CsrfCookieFilter(), BasicAuthenticationFilter.class)
                    .oauth2Login(oauth -> oauth
                            // Point at the SPA's own /login route. This suppresses Spring's
                            // default OAuth login-page generator (which would otherwise shadow the
                            // SPA at GET /login) and makes unauthenticated browser requests redirect
                            // to the SPA login screen instead.
                            .loginPage("/login")
                            .userInfoEndpoint(userInfo -> userInfo
                                    .oidcUserService(oidcUserService(oidc))))
                    // RP-initiated logout: a full-page GET to the logout path clears the local
                    // session and then redirects the browser to the IdP's end-session endpoint
                    // (with id_token_hint), so signing out of the app also ends the IdP SSO
                    // session instead of silently re-authenticating on the next login. Spring's
                    // handler reads the end-session URL from the provider metadata and appends the
                    // id_token_hint from the current OidcUser. GET (rather than the CSRF-protected
                    // POST default) keeps the SPA trigger a simple navigation, symmetric with the
                    // login redirect; the only exposure is a forced sign-out, which is benign.
                    .logout(logout -> logout
                            .logoutRequestMatcher(new AntPathRequestMatcher(oidc.logoutPath(), "GET"))
                            .logoutSuccessHandler(oidcLogoutSuccessHandler(clientRegistrations, oidc)))
                    // /api/** answers 401 (the SPA redirects to the authorization endpoint itself);
                    // a browser hitting any other protected route is sent to Keycloak as usual.
                    .exceptionHandling(ex -> ex.accessDeniedHandler(new JsonAccessDeniedHandler()).defaultAuthenticationEntryPointFor(
                            new JsonAuthenticationEntryPoint(),
                            request -> {
                                String uri = request.getRequestURI();
                                return uri != null && uri.startsWith("/api/");
                            }))
                    .build();
        }

        /**
         * Redirects to the IdP's {@code end_session_endpoint} after the local session is cleared,
         * passing {@code post_logout_redirect_uri} so the browser lands back on the SPA shell. The
         * target must be registered as a valid post-logout redirect URI on the IdP client.
         */
        private OidcClientInitiatedLogoutSuccessHandler oidcLogoutSuccessHandler(
                ClientRegistrationRepository clientRegistrations, OnnoAuthProperties.ResolvedOidc oidc) {
            OidcClientInitiatedLogoutSuccessHandler handler =
                    new OidcClientInitiatedLogoutSuccessHandler(clientRegistrations);
            handler.setPostLogoutRedirectUri(oidc.postLogoutRedirectUri());
            return handler;
        }

        /**
         * Loads the OIDC user, then layers IdP roles on top of the default scope authorities and
         * re-keys the principal name to the configured claim (e.g. {@code preferred_username}) so
         * the rest of the framework (e.g. the login→Employee identity link) sees a real username.
         */
        private OAuth2UserService<OidcUserRequest, OidcUser> oidcUserService(
                OnnoAuthProperties.ResolvedOidc oidc) {
            OidcUserService delegate = new OidcUserService();
            ClaimRoleConverter roleConverter = new ClaimRoleConverter(oidc);
            return userRequest -> {
                OidcUser user = delegate.loadUser(userRequest);

                Set<GrantedAuthority> authorities = new LinkedHashSet<>(user.getAuthorities());
                // Roles may live in the ID token / userinfo (Zitadel) or only in the access token
                // (Keycloak's default) — merge both so role mapping works regardless of the IdP and
                // any "add to ID token" mapper toggle.
                authorities.addAll(roleConverter.convert(user.getClaims()));
                authorities.addAll(roleConverter.convert(
                        decodeJwtClaims(userRequest.getAccessToken().getTokenValue())));

                String nameAttribute = oidc.principalClaim();
                if (user.getAttributes().get(nameAttribute) == null) {
                    log.warn("Configured principal claim '{}' is absent from the OIDC user; falling "
                            + "back to 'sub'. Check onno.auth.oidc.principal-claim.", nameAttribute);
                    nameAttribute = "sub";
                }
                return new DefaultOidcUser(authorities, user.getIdToken(), user.getUserInfo(), nameAttribute);
            };
        }
    }

    // ----------------------------------------------------------------------------------------
    // Mode: resource-server — stateless JWT bearer-token validation.
    // ----------------------------------------------------------------------------------------

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass(JwtAuthenticationConverter.class)
    @ConditionalOnProperty(prefix = "onno.auth", name = "mode", havingValue = "resource-server")
    static class ResourceServerAuthConfiguration {

        @Bean
        @ConditionalOnMissingBean(SecurityFilterChain.class)
        SecurityFilterChain onnoResourceServerSecurityFilterChain(HttpSecurity http,
                                                                  OnnoAuthProperties properties,
                                                                  OnnoAuthPaths paths) throws Exception {
            applyApiAuthorization(http, paths);
            applyEmbeddingPolicy(http, properties);
            // A missing token (exception handling) and a rejected one (the bearer filter) answer the
            // same problem, with the standard Bearer challenge header.
            JsonAuthenticationEntryPoint unauthenticated =
                    new JsonAuthenticationEntryPoint(new BearerTokenAuthenticationEntryPoint());
            return http
                    // Bearer-token clients carry no cookies, so the session and CSRF machinery
                    // that protects the cookie-based modes is just overhead here.
                    .sessionManagement(session -> session
                            .sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                    .csrf(AbstractHttpConfigurer::disable)
                    .oauth2ResourceServer(oauth -> oauth
                            .authenticationEntryPoint(unauthenticated)
                            .jwt(jwt -> jwt.jwtAuthenticationConverter(
                                    jwtAuthenticationConverter(
                                            properties.getOidc().resolvedForResourceServer()))))
                    .exceptionHandling(ex -> ex.accessDeniedHandler(new JsonAccessDeniedHandler()).authenticationEntryPoint(unauthenticated))
                    .formLogin(AbstractHttpConfigurer::disable)
                    .httpBasic(AbstractHttpConfigurer::disable)
                    .logout(AbstractHttpConfigurer::disable)
                    .build();
        }

        private JwtAuthenticationConverter jwtAuthenticationConverter(OnnoAuthProperties.ResolvedOidc oidc) {
            ClaimRoleConverter roleConverter = new ClaimRoleConverter(oidc);
            JwtAuthenticationConverter converter = new JwtAuthenticationConverter();
            converter.setPrincipalClaimName(oidc.principalClaim());
            converter.setJwtGrantedAuthoritiesConverter(jwt -> {
                Collection<GrantedAuthority> authorities = new LinkedHashSet<>(roleConverter.convert(jwt.getClaims()));
                // Preserve OAuth2 scopes as SCOPE_* authorities, matching Spring's default behaviour.
                Object scope = jwt.getClaim("scope");
                if (scope instanceof String s) {
                    for (String value : s.split(" ")) {
                        if (!value.isBlank()) {
                            authorities.add(new SimpleGrantedAuthority("SCOPE_" + value));
                        }
                    }
                }
                return authorities;
            });
            return converter;
        }
    }

    /**
     * Best-effort decode of a JWT's payload claims without verifying its signature — used only to
     * read role claims out of an already-trusted Keycloak access token in OIDC mode. Returns an
     * empty map for opaque (non-JWT) tokens or malformed input.
     */
    private static Map<String, Object> decodeJwtClaims(String token) {
        try {
            String[] parts = token.split("\\.");
            if (parts.length < 2) {
                return Map.of();
            }
            byte[] payload = Base64.getUrlDecoder().decode(parts[1]);
            @SuppressWarnings("unchecked")
            Map<String, Object> claims = new ObjectMapper().readValue(payload, Map.class);
            return claims;
        } catch (RuntimeException | IOException ex) {
            // Opaque (non-JWT) access token or malformed payload — no claims to merge. Logged at
            // debug so a genuinely broken token is diagnosable without noise on every opaque one.
            log.debug("Could not decode access-token claims ({}); treating as no extra claims.",
                    ex.getClass().getSimpleName());
            return Map.of();
        }
    }
}
