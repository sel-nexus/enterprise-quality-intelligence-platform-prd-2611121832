/** Map Vital Integrity semantic roles to CSS tokens. */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        surface: "var(--surface)",
        foreground: "var(--foreground)",
        muted: "var(--muted)",
        border: "var(--border)",
        primary: "var(--primary)",
        nav: "var(--nav)",
      },
      fontFamily: { sans: ["var(--font-sans)"] },
      borderRadius: { DEFAULT: "var(--radius)" },
    },
  },
  plugins: [],
};
