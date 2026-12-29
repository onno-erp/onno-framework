package su.onno.service;

import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static su.onno.service.PeriodParser.End.EXCLUSIVE;
import static su.onno.service.PeriodParser.End.INCLUSIVE;

class PeriodParserTest {
    @Test
    void dateOnlyEndAdvancesOnlyForInclusiveWindows() {
        var day = PeriodParser.parse("2024-02-29", "2024-02-29", INCLUSIVE);
        assertThat(day.from()).isEqualTo(LocalDateTime.of(2024, 2, 29, 0, 0));
        assertThat(day.to().operator()).isEqualTo("<");
        assertThat(day.to().bound()).isEqualTo(LocalDateTime.of(2024, 3, 1, 0, 0));

        var chart = PeriodParser.parse(null, "2024-02-29", EXCLUSIVE);
        assertThat(chart.from()).isNull();
        assertThat(chart.to().operator()).isEqualTo("<");
        assertThat(chart.to().bound()).isEqualTo(day.from());
        assertThat(PeriodParser.parse("2024-02-29", null, INCLUSIVE).to()).isNull();
    }

    @Test
    void exactTimeKeepsPrecisionAndRequestedOperator() {
        String time = "2026-03-31T15:00:00.123456";
        var point = PeriodParser.parse(time, time, INCLUSIVE);
        assertThat(point.to().operator()).isEqualTo("<=");
        assertThat(point.to().bound()).isEqualTo(LocalDateTime.parse(time));
        assertThat(PeriodParser.parse(null, time, EXCLUSIVE).to().operator()).isEqualTo("<");
    }

    @Test
    void subMicrosecondBoundsPreserveComparisonsAndValidateBeforeRounding() {
        String tick = "2026-03-31T12:00:00.000000001";
        var noon = LocalDateTime.of(2026, 3, 31, 12, 0);
        var point = PeriodParser.parse(tick, tick, INCLUSIVE);
        assertThat(point.from()).isEqualTo(noon.plusNanos(1000));
        assertThat(point.to().bound()).isEqualTo(noon);
        assertThat(PeriodParser.parse(null, tick, EXCLUSIVE).to().bound()).isEqualTo(noon.plusNanos(1000));
        String last = "2026-03-31T23:59:59.999999999";
        assertThat(PeriodParser.asOf(last).bound()).isEqualTo(LocalDateTime.parse("2026-03-31T23:59:59.999999"));
        assertThat(PeriodParser.parse(null, last, EXCLUSIVE).to().bound()).isEqualTo(LocalDateTime.parse("2026-04-01T00:00"));
        assertThatThrownBy(() -> PeriodParser.parse("2026-03-31T12:00:00.000000002", tick, EXCLUSIVE))
                .isInstanceOf(ServiceException.class);
    }

    @Test
    void invalidBoundsAreBadRequests() {
        for (String invalid : List.of("2025-02-29", "2026-03-31T12:00Z", "2026-03-31T12:00+02:00", "bad")) {
            assertThatThrownBy(() -> PeriodParser.parse(null, invalid, INCLUSIVE))
                    .isInstanceOfSatisfying(ServiceException.class, e -> assertThat(e.status().code()).isEqualTo(400));
        }
        assertThatThrownBy(() -> PeriodParser.parse("2026-04-01", "2026-03-31", INCLUSIVE))
                .isInstanceOf(ServiceException.class);
        assertThatThrownBy(() -> PeriodParser.dateTime("at", "2026-03-31"))
                .isInstanceOf(ServiceException.class);
    }
}
