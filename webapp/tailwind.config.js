/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  future: {
    hoverOnlyWhenSupported: true,
  },
  content: [
    "./pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./app/**/*.{ts,tsx}",
    "!./app/**/__tests__/**",
    "./src/**/*.{ts,tsx}",
    "*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      // `text-brand` alone draws brand text (globals.css --brand-text: black on light surfaces for contrast, purple on dark);
      // bg-brand, border-brand and the rest keep --brand.
      textColor: {
        brand: { DEFAULT: "hsl(var(--brand-text))" },
      },
      fontFamily: {
        sans: ["var(--font-body)", "sans-serif"],
        compact: ["var(--font-body)", "sans-serif"],
        data: ["var(--font-body)", "sans-serif"],
        brand: ["var(--font-body)", "sans-serif"],
      },
      // The Diatype variable font's weight axis. Body text is 360 (normal); medium and semibold
      // step above it so headings, active tabs and button labels read as a hierarchy. Nothing draws
      // lighter than body text, and nothing heavier than bold.
      fontWeight: {
        thin: "360",
        extralight: "360",
        light: "360",
        normal: "360",
        medium: "420",
        semibold: "480",
        bold: "540",
        extrabold: "540",
        black: "540",
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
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
        },
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
        },
        danger: {
          DEFAULT: "hsl(var(--danger))",
          foreground: "hsl(var(--danger-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        section: {
          foreground: "hsl(var(--section-foreground))",
        },
        "table-header": "hsl(var(--table-header))",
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
        "surface-1": "hsl(var(--surface-1))",
        "surface-2": "hsl(var(--surface-2))",
        "surface-hover": "hsl(var(--surface-hover))",
        "surface-raised": "hsl(var(--surface-raised))",
        "surface-inset": "hsl(var(--surface-inset))",
        // The secondary button's fill and hover fill (its border is the hairline `border-border`).
        "control-secondary": {
          DEFAULT: "hsl(var(--control-secondary))",
          hover: "hsl(var(--control-secondary-hover))",
        },
        hover: "hsl(var(--hover-overlay))",
        "field-top": "hsl(var(--field-top))",
        "field-bottom": "hsl(var(--field-bottom))",
        brand: {
          DEFAULT: "hsl(var(--brand))",
          foreground: "hsl(var(--brand-foreground))",
          soft: "hsl(var(--brand-soft))",
          "soft-foreground": "hsl(var(--brand-soft-foreground))",
          light: "hsl(var(--brand-light))",
        },
        "accent-primary": {
          DEFAULT: "hsl(var(--accent-primary))",
          foreground: "hsl(var(--accent-primary-foreground))",
          hover: "hsl(var(--accent-primary-hover))",
        },
        "accent-emphasis": {
          DEFAULT: "hsl(var(--accent-emphasis))",
          foreground: "hsl(var(--accent-emphasis-foreground))",
          soft: "hsl(var(--accent-emphasis-soft))",
        },
        progress: {
          DEFAULT: "hsl(var(--progress))",
          track: "hsl(var(--progress-track))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        xs: "var(--radius-xs)",
        // `rounded-radius-control` for buttons and the header search field, `rounded-radius-card` for cards.
        "radius-control": "var(--radius-control)",
        "radius-card": "var(--radius-card)",
        "radius-control-secondary": "var(--radius-control-secondary)",
        "radius-sm": "var(--radius-sm)",
        "radius-md": "var(--radius-md)",
        "radius-lg": "var(--radius-lg)",
        "radius-xl": "var(--radius-xl)",
      },
      boxShadow: {
        "elev-1": "var(--elev-1)",
        "elev-2": "var(--elev-2)",
        "elev-3": "var(--elev-3)",
      },
      fontSize: {
        "2xs": ["0.625rem", { lineHeight: "0.75rem" }],
        xs: ["0.75rem", { lineHeight: "1rem" }],
        sm: ["0.875rem", { lineHeight: "1.25rem" }],
        base: ["1rem", { lineHeight: "1.5rem" }],
        lg: ["1.125rem", { lineHeight: "1.75rem" }],
        xl: ["1.25rem", { lineHeight: "1.75rem" }],
        "2xl": ["1.5rem", { lineHeight: "2rem" }],
        "3xl": ["1.875rem", { lineHeight: "2.25rem" }],
        "4xl": ["2.25rem", { lineHeight: "2.5rem" }],
        "5xl": ["3rem", { lineHeight: "1" }],
      },
      keyframes: {
        "accordion-down": {
          from: { height: 0 },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: 0 },
        },
        // The header bell's hover: a short swing either way from its top. It ends at the 1.08 scale every hovered
        // header icon has, so the bell doesn't jump when the swing stops.
        "icon-wiggle": {
          "0%": { transform: "rotate(0deg) scale(1)" },
          "30%": { transform: "rotate(-12deg) scale(1.08)" },
          "65%": { transform: "rotate(9deg) scale(1.08)" },
          "100%": { transform: "rotate(0deg) scale(1.08)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "icon-wiggle": "icon-wiggle 0.2s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
}
