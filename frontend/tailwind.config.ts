import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-inter)", "Inter", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
        // Modal & setup-checklist headings (Figma geometric sans)
        display: ["var(--font-dm-sans)", "DM Sans", "var(--font-inter)", "sans-serif"],
        // Landing hero headline (Figma: Helvetica)
        hero: ["Helvetica Neue", "Helvetica", "Arial", "sans-serif"],
      },
      colors: {
        brand: {
          DEFAULT: "#33A7F5",
          hover: "#2986C4",
          navy: "#0F324A",
          ink: "#06141E",
        },
      },
    },
  },
  plugins: [],
};

export default config;
