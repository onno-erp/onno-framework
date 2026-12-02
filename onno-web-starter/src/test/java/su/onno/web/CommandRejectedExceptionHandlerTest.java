package su.onno.web;

import su.onno.command.CommandRejectedException;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import static org.assertj.core.api.Assertions.assertThat;

class CommandRejectedExceptionHandlerTest {

    @Test
    void mapsExpectedBusinessRejectionToStructured422() {
        CommandRejectedException exception = CommandRejectedException.builder()
                .title("Approval blocked")
                .message("The room is occupied")
                .fieldError("reason", "Only soft conflicts may be justified")
                .build();

        var response = new OnnoExceptionHandler().command(exception);

        assertThat(response.getStatus()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY.value());
        assertThat(response.getProperties()).containsEntry("feedback", exception.feedback());
        assertThat(response.getProperties()).containsEntry("fieldErrors", exception.feedback().fieldErrors());
    }
}
