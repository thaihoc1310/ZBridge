/** @type {import('tailwindcss').Config} */
const withAlpha = (variable) => `rgb(var(${variable}) / <alpha-value>)`;

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        background: withAlpha("--background"),
        foreground: withAlpha("--foreground"),
        muted: withAlpha("--muted"),
        "muted-foreground": withAlpha("--muted-foreground"),
        accent: withAlpha("--accent"),
        "accent-secondary": withAlpha("--accent-secondary"),
        "accent-soft": withAlpha("--accent-soft"),
        border: withAlpha("--border"),
        card: withAlpha("--card"),
        input: withAlpha("--input"),
        popover: withAlpha("--popover"),
        inverse: withAlpha("--inverse"),
        "inverse-fg": withAlpha("--inverse-fg"),
        danger: {
          bg: withAlpha("--danger-bg"),
          fg: withAlpha("--danger-fg"),
          border: withAlpha("--danger-border"),
        },
        success: {
          bg: withAlpha("--success-bg"),
          fg: withAlpha("--success-fg"),
          border: withAlpha("--success-border"),
        },
        warning: {
          bg: withAlpha("--warning-bg"),
          fg: withAlpha("--warning-fg"),
          border: withAlpha("--warning-border"),
        },
        info: {
          bg: withAlpha("--info-bg"),
          fg: withAlpha("--info-fg"),
          border: withAlpha("--info-border"),
        },
        code: {
          bg: withAlpha("--code-bg"),
          fg: withAlpha("--code-fg"),
          key: withAlpha("--code-key"),
          string: withAlpha("--code-string"),
          number: withAlpha("--code-number"),
          keyword: withAlpha("--code-keyword"),
          punct: withAlpha("--code-punct"),
        },
      },
      fontFamily: {
        sans: ["Fira Sans", "system-ui", "sans-serif"],
        // Headings use the text face (semibold) instead of a decorative serif.
        display: ["Fira Sans", "system-ui", "sans-serif"],
        mono: ["Fira Code", "monospace"],
      },
      boxShadow: {
        card: "var(--shadow-card)",
        "card-hover": "var(--shadow-card-hover)",
        accent: "0 1px 2px rgba(15, 23, 42, 0.08)",
      },
      keyframes: {
        pulseSoft: { "0%,100%": { opacity: "1", transform: "scale(1)" }, "50%": { opacity: ".65", transform: "scale(1.25)" } },
        spinSlow: { to: { transform: "rotate(360deg)" } },
        float: { "0%,100%": { transform: "translateY(0)" }, "50%": { transform: "translateY(-10px)" } },
        panelIn: { from: { gridTemplateRows: "0fr", opacity: "0", transform: "translateY(-6px)" }, to: { gridTemplateRows: "1fr", opacity: "1", transform: "none" } },
        panelOut: { from: { gridTemplateRows: "1fr", opacity: "1" }, to: { gridTemplateRows: "0fr", opacity: "0" } },
        rowIn: { from: { opacity: "0", transform: "translateY(-4px)" }, to: { opacity: "1", transform: "none" } },
        flash: { from: { opacity: "1" }, to: { opacity: "0" } },
        tagFade: { "0%,55%": { opacity: "1" }, "100%": { opacity: "0" } },
      },
      animation: {
        "panel-in": "panelIn 250ms ease-out",
        "panel-out": "panelOut 250ms ease-out forwards",
        "row-in": "rowIn 200ms ease-out",
        flash: "flash 1500ms ease-out forwards",
        "tag-fade": "tagFade 1500ms ease-out forwards",
        "pulse-soft": "pulseSoft 2s ease-in-out infinite",
        "spin-slow": "spinSlow 12s linear infinite",
        float: "float 5s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};
