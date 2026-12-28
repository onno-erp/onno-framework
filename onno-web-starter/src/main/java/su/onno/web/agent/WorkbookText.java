package su.onno.web.agent;

import org.apache.commons.csv.CSVFormat;
import org.apache.poi.openxml4j.exceptions.OpenXML4JException;
import org.apache.poi.openxml4j.opc.OPCPackage;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.util.CellReference;
import org.apache.poi.util.XMLHelper;
import org.apache.poi.xssf.eventusermodel.ReadOnlySharedStringsTable;
import org.apache.poi.xssf.eventusermodel.XSSFReader;
import org.apache.poi.xssf.eventusermodel.XSSFSheetXMLHandler;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import su.onno.agent.spi.AgentFileReader;

import javax.xml.parsers.ParserConfigurationException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.math.MathContext;
import java.nio.charset.StandardCharsets;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import java.util.zip.ZipInputStream;

/**
 * An Excel workbook ({@code .xlsx}) as CSV, sheet by sheet, for the agent chat. Values are written
 * plainly, not as the cells display them: full numbers without separators and ISO dates. Rows are
 * streamed, and a workbook that unpacks to far more than it weighs is refused.
 */
public final class WorkbookText implements AgentFileReader {
    private static final long MAX_UNPACKED = 50L * 1024 * 1024;
    private static final Pattern DATE_1904 = Pattern.compile("date1904\\s*=\\s*[\"'](?:1|true)[\"']");

    @Override
    public String read(byte[] data, int maxLength) {
        if (data.length < 4 || data[0] != 'P' || data[1] != 'K' || data[2] != 3 || data[3] != 4) return null;
        if (!isWorkbookOfSensibleSize(data)) return null;
        var out = new StringBuilder();
        try (var file = OPCPackage.open(new ByteArrayInputStream(data))) {
            var reader = new XSSFReader(file);
            var strings = new ReadOnlySharedStringsTable(file);
            var styles = reader.getStylesTable();
            var format = new PlainFormat(date1904(reader));
            var sheets = (XSSFReader.SheetIterator) reader.getSheetsData();
            while (sheets.hasNext()) {
                try (var sheet = sheets.next()) {
                    if (!out.isEmpty()) out.append('\n');
                    out.append("Sheet \"").append(sheets.getSheetName()).append("\":\n");
                    var parser = XMLHelper.newXMLReader();
                    parser.setContentHandler(new XSSFSheetXMLHandler(styles, null, strings, new Rows(out, maxLength), format, false));
                    parser.parse(new InputSource(sheet));
                }
            }
        } catch (LongEnough full) {
            return out.toString();
        } catch (IOException | OpenXML4JException | SAXException | ParserConfigurationException | RuntimeException broken) {
            // A damaged workbook, or another kind of file in the same container.
            return null;
        }
        return out.toString();
    }

    private static boolean isWorkbookOfSensibleSize(byte[] data) {
        boolean workbook = false;
        long unpacked = 0;
        var buffer = new byte[8192];
        try (var zip = new ZipInputStream(new ByteArrayInputStream(data))) {
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                workbook |= entry.getName().equals("xl/workbook.xml");
                for (int read = zip.read(buffer); read >= 0; read = zip.read(buffer)) {
                    unpacked += read;
                    if (unpacked > MAX_UNPACKED) return false;
                }
            }
        } catch (IOException | IllegalArgumentException broken) {
            return false;
        }
        return workbook;
    }

    /** Old Mac workbooks count days from 1904; read otherwise their dates are four years off. */
    private static boolean date1904(XSSFReader reader) throws IOException, OpenXML4JException {
        try (var workbook = reader.getWorkbookData()) {
            return DATE_1904.matcher(new String(workbook.readAllBytes(), StandardCharsets.UTF_8)).find();
        }
    }

    private static final class PlainFormat extends DataFormatter {
        private final boolean date1904;

        PlainFormat(boolean date1904) {
            this.date1904 = date1904;
        }

        @Override
        public String formatRawCellContents(double value, int formatIndex, String format) {
            if (DateUtil.isADateFormat(formatIndex, format) && DateUtil.isValidExcelDate(value)) {
                var date = DateUtil.getLocalDateTime(value, date1904, true);
                if (value < 1) return date.toLocalTime().toString();
                return date.toLocalTime().equals(LocalTime.MIDNIGHT) ? date.toLocalDate().toString() : date.toString();
            }
            // Excel shows 15 digits; the rest is the noise of binary fractions.
            var number = new BigDecimal(value).round(new MathContext(15));
            boolean percent = format != null && format.contains("%");
            if (percent) number = number.movePointRight(2);
            return (number.signum() == 0 ? "0" : number.stripTrailingZeros().toPlainString()) + (percent ? "%" : "");
        }
    }

    private static final class Rows implements XSSFSheetXMLHandler.SheetContentsHandler {
        private final StringBuilder out;
        private final int maxLength;
        private final List<String> cells = new ArrayList<>();

        Rows(StringBuilder out, int maxLength) {
            this.out = out;
            this.maxLength = maxLength;
        }

        @Override
        public void startRow(int row) {
            cells.clear();
        }

        @Override
        public void cell(String reference, String value, org.apache.poi.xssf.usermodel.XSSFComment comment) {
            if (value == null || value.isBlank()) return;
            int column = reference == null ? cells.size() : new CellReference(reference).getCol();
            while (cells.size() < column) cells.add("");
            cells.add(value.strip());
        }

        @Override
        public void endRow(int row) {
            if (cells.isEmpty()) return;
            out.append(CSVFormat.DEFAULT.format(cells.toArray())).append('\n');
            if (out.length() > maxLength) throw new LongEnough();
        }
    }

    private static final class LongEnough extends RuntimeException {
        LongEnough() {
            super(null, null, false, false);
        }
    }
}
