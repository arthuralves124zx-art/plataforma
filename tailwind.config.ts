import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        // Tokens semânticos no padrão shadcn/ui, mapeados para a paleta Luminn.
        background: "#08090d",
        foreground: "#f3f4f8",
        border: "#242936",
        input: "#242936",
        ring: "#8b70ff",
        primary: { DEFAULT: "#7355f6", foreground: "#ffffff" },
        secondary: { DEFAULT: "#151822", foreground: "#f3f4f8" },
        destructive: { DEFAULT: "#ef4444", foreground: "#ffffff" },
        muted: { DEFAULT: "#151822", foreground: "#9ba1b3" },
        accent: { DEFAULT: "#1b1f2b", foreground: "#f3f4f8" },
        card: { DEFAULT: "#101219", foreground: "#f3f4f8" },
        canvas: "#08090d",
        surface: {
          DEFAULT: "#101219",
          raised: "#151822",
          hover: "#1b1f2b",
          border: "#242936",
        },
        ink: {
          DEFAULT: "#f3f4f8",
          muted: "#9ba1b3",
          faint: "#646b7d",
        },
        brand: {
          50: "#f2efff",
          100: "#e5dfff",
          200: "#c9beff",
          300: "#a894ff",
          400: "#8b70ff",
          500: "#7355f6",
          600: "#5f3ee0",
          700: "#4b2eb5",
          800: "#3b278c",
          900: "#291d61",
        },
        aqua: {
          300: "#67e8f9",
          400: "#22d3ee",
          500: "#06b6d4",
        },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        display: ["Manrope", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(139,112,255,.18), 0 18px 60px -20px rgba(115,85,246,.45)",
        card: "0 12px 40px -24px rgba(0,0,0,.9)",
      },
      backgroundImage: {
        "brand-gradient": "linear-gradient(135deg, #8b70ff 0%, #5f3ee0 55%, #22d3ee 140%)",
        "surface-sheen": "linear-gradient(160deg, rgba(255,255,255,.045), rgba(255,255,255,0) 45%)",
      },
      keyframes: {
        "fade-up": {
          from: { opacity: "0", transform: "translateY(10px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        shimmer: {
          "100%": { transform: "translateX(100%)" },
        },
      },
      animation: {
        "fade-up": "fade-up .45s cubic-bezier(.2,.7,.2,1) both",
        "fade-in": "fade-in .3s ease both",
        shimmer: "shimmer 1.6s infinite",
      },
    },
  },
  plugins: [],
};

export default config;
