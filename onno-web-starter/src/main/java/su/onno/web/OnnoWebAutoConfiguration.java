package su.onno.web;

import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;

/** Registers the shared MVC error boundary independently of UI and authentication. */
@AutoConfiguration
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class OnnoWebAutoConfiguration {
    @Bean
    @ConditionalOnMissingBean
    public OnnoExceptionHandler onnoExceptionHandler() {
        return new OnnoExceptionHandler();
    }
}
