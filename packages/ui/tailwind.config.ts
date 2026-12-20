import type { Config } from "tailwindcss";

const config: Omit<Config, "content"> = {
  darkMode: ["class"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-inter)", "Inter", "system-ui", "sans-serif"],
      },
      colors: {
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        surface: {
          DEFAULT: "hsl(var(--surface))",
          elevated: "hsl(var(--surface-elevated))",
          muted: "hsl(var(--surface-muted))",
        },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        slot: {
          available: {
            bg: "hsl(var(--slot-available-bg))",
            border: "hsl(var(--slot-available-border))",
            fg: "hsl(var(--slot-available-fg))",
          },
          held: {
            bg: "hsl(var(--slot-held-bg))",
            border: "hsl(var(--slot-held-border))",
            fg: "hsl(var(--slot-held-fg))",
          },
          booked: {
            bg: "hsl(var(--slot-booked-bg))",
            border: "hsl(var(--slot-booked-border))",
            fg: "hsl(var(--slot-booked-fg))",
          },
          "checked-in": {
            bg: "hsl(var(--slot-checked-in-bg))",
            border: "hsl(var(--slot-checked-in-border))",
            fg: "hsl(var(--slot-checked-in-fg))",
          },
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [],
};

export default config;
