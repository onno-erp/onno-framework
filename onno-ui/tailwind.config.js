import animate from "tailwindcss-animate";

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      fontFamily: {
        sans: [
          "SF Pro Text",
          "SF Pro Display",
          "-apple-system",
          "BlinkMacSystemFont",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
      },
      fontSize: {
        xs: ["12px", { lineHeight: "16px" }],
        sm: ["13px", { lineHeight: "18px" }],
        base: ["14px", { lineHeight: "20px" }],
        lg: ["14px", { lineHeight: "20px" }],
        xl: ["24px", { lineHeight: "30px" }],
        "2xl": ["24px", { lineHeight: "30px" }],
        "3xl": ["24px", { lineHeight: "30px" }],
        "4xl": ["24px", { lineHeight: "30px" }],
        // A modal's title only: it stands alone, without a page header to lean on.
        dialog: ["16px", { lineHeight: "22px", letterSpacing: "-0.2px" }],
        // The one size above a page title: a figure or time the whole page or card is about.
        display: ["32px", { lineHeight: "36px", letterSpacing: "-0.6px" }],
      },
      fontWeight: {
        normal: "400",
        medium: "500",
        semibold: "500",
        bold: "500",
      },
      spacing: {
        "icon-nav": "var(--icon-navigation)",
        "icon-card": "var(--icon-card)",
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        canvas: "hsl(var(--canvas))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        tertiary: "hsl(var(--tertiary-foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
          text: "hsl(var(--destructive-text))",
        },
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
          text: "hsl(var(--success-text))",
          solid: "hsl(var(--success-solid))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
          text: "hsl(var(--warning-text))",
          solid: "hsl(var(--warning-solid))",
        },
        info: {
          text: "hsl(var(--info-text))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
      },
      boxShadow: {
        // Only for surfaces above the page: popovers, menus, floating windows.
        raised: "var(--shadow-raised)",
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        // Configurable shape tokens (see index.css). Prefer the self-explanatory aliases in new
        // code: rounded-pill, rounded-field, rounded-panel. The older control/card names remain.
        pill: "var(--radius-control)",
        control: "var(--radius-control)",
        field: "var(--radius-field)",
        panel: "var(--radius-card)",
        card: "var(--radius-card)",
      },
    },
  },
  plugins: [animate],
};
