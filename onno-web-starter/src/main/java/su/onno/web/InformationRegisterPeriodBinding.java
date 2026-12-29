package su.onno.web;

import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.InitBinder;
import su.onno.service.PeriodParser;

import java.beans.PropertyEditorSupport;
import java.time.LocalDateTime;

/** Keep typed controller parameters in sync with information-register exports. */
interface InformationRegisterPeriodBinding {
    @InitBinder({"from", "to", "at"})
    default void bindPeriod(WebDataBinder binder) {
        binder.registerCustomEditor(LocalDateTime.class, new PropertyEditorSupport() {
            @Override
            public void setAsText(String text) {
                setValue(PeriodParser.dateTime(binder.getObjectName(), text));
            }
        });
    }
}
