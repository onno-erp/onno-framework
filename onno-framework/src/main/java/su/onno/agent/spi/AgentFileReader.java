package su.onno.agent.spi;

/**
 * Turns an attached file the AI model cannot read, such as a spreadsheet, into text for the agent
 * chat. {@code onno-web-starter} has one for Excel workbooks; without a reader only images, PDFs and
 * text files can be attached.
 */
@FunctionalInterface
public interface AgentFileReader {

    /**
     * @param data      the file's content, which decides what it is; it is not to be trusted
     * @param maxLength how much text the chat accepts; a reader may stop once it has written more
     * @return the file as text, or {@code null} when it is not of a kind this reader knows
     */
    String read(byte[] data, int maxLength);
}
