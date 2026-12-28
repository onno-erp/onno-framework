package su.onno.web.agent;

import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.assertj.core.api.Assertions.assertThat;

class WorkbookTextTest {
    private final WorkbookText reader = new WorkbookText();

    @Test
    void writesEverySheetWithPlainValues() throws IOException {
        try (var workbook = new XSSFWorkbook()) {
            var sheet = workbook.createSheet("Prices");
            var header = sheet.createRow(0);
            header.createCell(0).setCellValue("Name, full");
            header.createCell(2).setCellValue("Price");
            var row = sheet.createRow(2);
            row.createCell(0).setCellValue("Мастер");
            styled(workbook, row.createCell(1), "dd.mm.yyyy").setCellValue(LocalDate.of(2026, 3, 9));
            styled(workbook, row.createCell(2), "#,##0").setCellValue(1234.56);
            styled(workbook, row.createCell(3), "0%").setCellValue(0.15);
            styled(workbook, row.createCell(4), "m/d/yy h:mm").setCellValue(LocalDateTime.of(2026, 3, 9, 14, 30));
            row.createCell(5).setCellValue(0.1 + 0.2);
            row.createCell(6).setCellValue(true);
            workbook.createSheet("Empty");
            assertThat(reader.read(bytes(workbook), 1000)).isEqualTo("""
                    Sheet "Prices":
                    "Name, full",,Price
                    Мастер,2026-03-09,1234.56,15%,2026-03-09T14:30,0.3,TRUE

                    Sheet "Empty":
                    """);
        }
    }

    @Test
    void stopsOnceThereIsTooMuch() throws IOException {
        try (var workbook = new XSSFWorkbook()) {
            var sheet = workbook.createSheet();
            for (int i = 0; i < 1000; i++) sheet.createRow(i).createCell(0).setCellValue("row " + i);
            assertThat(reader.read(bytes(workbook), 100).length()).isBetween(101, 200);
        }
    }

    @Test
    void refusesOtherArchivesAndOnesThatUnpackToTooMuch() throws IOException {
        assertThat(reader.read("a,b".getBytes(), 100)).isNull();
        assertThat(reader.read(new byte[] {'P', 'K', 3, 4, 0}, 100)).isNull();
        assertThat(reader.read(zip("readme.txt", 10), 100)).isNull();
        assertThat(reader.read(zip("xl/workbook.xml", 10), 100)).isNull();
        assertThat(reader.read(zip("xl/workbook.xml", 51 << 20), 100)).isNull();
    }

    private static org.apache.poi.ss.usermodel.Cell styled(Workbook workbook, org.apache.poi.ss.usermodel.Cell cell, String format) {
        var style = workbook.createCellStyle();
        style.setDataFormat(workbook.createDataFormat().getFormat(format));
        cell.setCellStyle(style);
        return cell;
    }

    private static byte[] bytes(Workbook workbook) throws IOException {
        var out = new ByteArrayOutputStream();
        workbook.write(out);
        return out.toByteArray();
    }

    private static byte[] zip(String name, int size) throws IOException {
        var out = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry(name));
            zip.write(new byte[size]);
        }
        return out.toByteArray();
    }
}
