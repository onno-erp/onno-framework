package su.onno.error.http;

import java.util.List;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.autoconfigure.web.servlet.WebMvcAutoConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.web.servlet.DispatcherServlet;
import org.springframework.web.servlet.HandlerExceptionResolver;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Registers the problem+json error boundary for Spring MVC, independently of the UI and auth
 * starters. Runs after {@link WebMvcAutoConfiguration} so an application that enabled
 * {@code spring.mvc.problemdetails} keeps Boot's handler for its own controllers; requests under
 * {@code /api/} that no controller took are answered by {@link OnnoApiRoutingErrors}.
 */
@AutoConfiguration(after = WebMvcAutoConfiguration.class)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@ConditionalOnClass(DispatcherServlet.class)
public class OnnoErrorAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean
    public OnnoExceptionHandler onnoExceptionHandler(ObjectProvider<BalanceDisclosure> balances) {
        return new OnnoExceptionHandler(balances.getIfAvailable(() -> BalanceDisclosure.NONE));
    }

    @Bean
    @ConditionalOnMissingBean
    public OnnoFrameworkExceptionHandler onnoFrameworkExceptionHandler(OnnoExceptionHandler domain) {
        return new OnnoFrameworkExceptionHandler(domain);
    }

    /**
     * {@link OnnoApiRoutingErrors} first in MVC's resolver chain, so it sees an unmatched
     * {@code /api/} request before any advice. Not a bean of its own: the DispatcherServlet would
     * otherwise also run it outside that chain.
     */
    @Bean
    public WebMvcConfigurer onnoApiRoutingErrors() {
        return new WebMvcConfigurer() {
            @Override
            public void extendHandlerExceptionResolvers(List<HandlerExceptionResolver> resolvers) {
                resolvers.add(0, new OnnoApiRoutingErrors());
            }
        };
    }
}
