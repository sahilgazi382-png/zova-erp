/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "BlinkMacSystemFont", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      colors: {
        canvas: "#09090b",
        surface: {
          DEFAULT: "#111113",
          elevated: "#18181b",
          border: "#27272a",
        },
        // Keep legacy token names mapped to crisp neutral zinc scale for full compatibility
        obsidian: {
          950: "#09090b",
          900: "#111113",
          850: "#141417",
          800: "#18181b",
        },
        brand: {
          400: "#34d399",
          500: "#10b981",
          600: "#059669",
        },
      },
      boxShadow: {
        subtle: "0 1px 2px 0 rgba(0, 0, 0, 0.35)",
        overlay: "0 16px 40px -12px rgba(0, 0, 0, 0.7)",
        // Neutralized legacy shadows (no neon glow)
        glass: "0 1px 2px 0 rgba(0, 0, 0, 0.35)",
        glow: "none",
      },
    },
  },
  plugins: [],
};
