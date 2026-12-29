package su.onno.metadata;

import su.onno.fixtures.NotARegister;
import su.onno.fixtures.TestOverdraftRegister;
import su.onno.fixtures.TestCostRegister;
import su.onno.fixtures.TestStockRegister;
import su.onno.fixtures.TestSalesRegister;
import su.onno.model.AccumulationType;
import su.onno.model.PostingOrder;

import su.onno.annotations.AccumulationRegister;
import su.onno.annotations.Dimension;
import su.onno.annotations.InformationRegister;
import su.onno.model.AccumulationRecord;
import su.onno.model.InformationRecord;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.*;

class RegisterMetadataScannerTest {

    private MetadataScanner scanner;

    @BeforeEach
    void setUp() {
        scanner = new MetadataScanner(new DefaultNamingStrategy());
    }

    @Test
    void scanRegister_balanceRegister_returnsCorrectDescriptor() {
        AccumulationRegisterDescriptor desc = scanner.scanRegister(TestStockRegister.class);

        assertThat(desc.logicalName()).isEqualTo("TestStock");
        assertThat(desc.tableName()).isEqualTo("register_test_stock");
        assertThat(desc.totalsTableName()).isEqualTo("register_test_stock_totals");
        assertThat(desc.javaClass()).isEqualTo(TestStockRegister.class);
        assertThat(desc.accumulationType()).isEqualTo(AccumulationType.BALANCE);
        assertThat(desc.allowNegative()).isFalse();
        assertThat(desc.postingOrder()).isEqualTo(PostingOrder.INDEPENDENT);
    }

    @Test
    void scanRegister_findsDimensions() {
        AccumulationRegisterDescriptor desc = scanner.scanRegister(TestStockRegister.class);

        assertThat(desc.dimensions()).hasSize(2);
        assertThat(desc.dimensions().stream().map(AttributeDescriptor::fieldName))
                .containsExactlyInAnyOrder("product", "warehouse");
    }

    @Test
    void scanRegister_findsResources() {
        AccumulationRegisterDescriptor desc = scanner.scanRegister(TestStockRegister.class);

        assertThat(desc.resources()).hasSize(1);
        assertThat(desc.resources().get(0).fieldName()).isEqualTo("quantity");
        assertThat(desc.resources().get(0).precision()).isEqualTo(15);
        assertThat(desc.resources().get(0).scale()).isEqualTo(2);
    }

    @Test
    void scanRegister_turnoverRegister() {
        AccumulationRegisterDescriptor desc = scanner.scanRegister(TestSalesRegister.class);

        assertThat(desc.accumulationType()).isEqualTo(AccumulationType.TURNOVER);
        assertThat(desc.dimensions()).hasSize(1);
        assertThat(desc.resources()).hasSize(2);
    }

    @Test
    void scanRegister_negativeBalancePolicy() {
        AccumulationRegisterDescriptor desc = scanner.scanRegister(TestOverdraftRegister.class);

        assertThat(desc.accumulationType()).isEqualTo(AccumulationType.BALANCE);
        assertThat(desc.allowNegative()).isTrue();
    }

    @Test
    void scanRegister_chronologicalPostingPolicy() {
        AccumulationRegisterDescriptor desc = scanner.scanRegister(TestCostRegister.class);

        assertThat(desc.postingOrder()).isEqualTo(PostingOrder.CHRONOLOGICAL);
    }

    @AccumulationRegister(name = "Keyed", postingOrder = PostingOrder.CHRONOLOGICAL)
    static class KeyedRegister extends AccumulationRecord {
        @Dimension(sequenceKey = true) private String product;
        @Dimension private String batch;
    }

    @AccumulationRegister(name = "KeyedIndependent")
    static class KeyedIndependentRegister extends AccumulationRecord {
        @Dimension(sequenceKey = true) private String product;
    }

    @InformationRegister(name = "KeyedFacts")
    static class KeyedInformationRegister extends InformationRecord {
        @Dimension(sequenceKey = true) private String product;
    }

    @Test
    void scanRegister_sequenceKey() {
        assertThat(scanner.scanRegister(KeyedRegister.class).sequenceKey())
                .extracting(AttributeDescriptor::fieldName).containsExactly("product");
        assertThat(scanner.scanRegister(TestCostRegister.class).sequenceKey()).isEmpty();
    }

    @Test
    void scanRegister_sequenceKeyWithoutChronologicalOrder_throws() {
        assertThatThrownBy(() -> scanner.scanRegister(KeyedIndependentRegister.class))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("[product]").hasMessageContaining("CHRONOLOGICAL");
        assertThatThrownBy(() -> scanner.scanInformationRegister(KeyedInformationRegister.class))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("chronological accumulation registers");
    }

    @Test
    void scanRegister_classWithoutAnnotation_throws() {
        assertThatThrownBy(() -> scanner.scanRegister(String.class))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("not annotated with @AccumulationRegister");
    }

    @Test
    void scanRegister_annotatedClassNotExtendingAccumulationRecord_throws() {
        assertThatThrownBy(() -> scanner.scanRegister(NotARegister.class))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("must extend AccumulationRecord");
    }
}
