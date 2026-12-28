package su.onno.web;

/**
 * A consumer's brand color overrides for one mode (light or dark). Every field is
 * nullable: a {@code null} keeps the client's default for that slot, so an app can
 * override just {@code primary} and inherit the rest of the neutral scale.
 *
 * <p>{@code primary} is the brand accent. The client derives its tints from it, so
 * {@code primarySoft} is accepted for older configurations and has no effect.</p>
 *
 * @param page        the canvas behind the sidebar, the tabs and the content panel (a phone's page is {@code surface})
 * @param surface     card / panel fill
 * @param border      hairline strokes and separators
 * @param text        accepted, no effect; text follows the theme
 * @param muted       accepted, no effect; secondary text follows the theme
 * @param primary     brand accent (primary buttons, links, focus, selection)
 * @param primarySoft accepted, no effect; tints derive from {@code primary}
 */
public record BrandPalette(
        String page, String surface, String border, String text, String muted,
        String primary, String primarySoft) {

    private static final BrandPalette EMPTY = new BrandPalette(null, null, null, null, null, null, null);

    /** No overrides — every slot keeps the renderer default. */
    public static BrandPalette empty() {
        return EMPTY;
    }

    /** True when nothing is overridden, so the renderer can skip merging entirely. */
    public boolean isEmpty() {
        return page == null && surface == null && border == null && text == null
                && muted == null && primary == null && primarySoft == null;
    }
}
