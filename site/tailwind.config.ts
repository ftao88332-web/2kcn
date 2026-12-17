import type { Config } from "tailwindcss";

/** 2K Card Lab Design System v2
 *  —— 颜色 / 圆角 / 阴影 / 间距全部来自 app/globals.css 里的 --sk-* 变量，
 *     组件只允许引用这里暴露的语义 token（court / accent / ink / muted / gain / danger / warning），
 *     不允许在各页面写死十六进制色值。 */
const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // 语义色（与 globals.css 的 CSS 变量一一对应）
        court: {
          900: "#10141D", // page   页面背景
          800: "#151B26", // sub    次级背景（导航 / 容器）
          700: "#191F2B", // card   卡片背景
          650: "#202A39", // hover  悬停背景
          600: "#293343", // line   边框 / 分割线
        },
        surface: {
          page: "#10141D",
          sunken: "#0C1017",
          sub: "#151B26",
          card: "#191F2B",
          hover: "#202A39",
          line: "#293343",
        },
        accent: "#55A7FF", // 品牌强调
        ink: "#F3F5F8", // 主要文字
        muted: "#A3ADBC", // 次要文字
        gain: "#36C98F", // 成功 / 上涨
        danger: "#EF6464", // 错误 / 下跌
        warning: "#E9B75A", // 警告
        // 徽章等级色（只用于徽章，不用于卡种宝石等级）
        badge: {
          bronze: "#B77945",
          silver: "#BFC7D1",
          gold: "#EABF53",
          hof: "#A78BFA",
          legend: "#F59E0B",
        },
        // 统一中性灰阶：覆盖 Tailwind 默认 slate，让历史遗留的 slate-* 也落进同一套色板
        slate: {
          50: "#F3F5F8",
          100: "#E6EAF1",
          200: "#D2D8E2",
          300: "#C4CBD7",
          400: "#A3ADBC",
          500: "#7E8899",
          600: "#5C6675",
          700: "#3A4557",
          800: "#28313F",
          900: "#1A212C",
        },
      },
      fontFamily: {
        sans: ["Inter", "MiSans", "Microsoft YaHei", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
      borderRadius: {
        sm: "6px",
        DEFAULT: "8px",
        md: "10px",
        lg: "12px",
        xl: "16px",
        "2xl": "20px",
      },
      maxWidth: {
        page: "1440px",
      },
      spacing: {
        nav: "64px",
        page: "clamp(16px, 3vw, 40px)",
      },
      boxShadow: {
        card: "0 1px 2px rgba(0,0,0,.35), 0 10px 30px -18px rgba(0,0,0,.65)",
        pop: "0 20px 50px -16px rgba(0,0,0,.75)",
      },
      transitionTimingFunction: {
        sk: "cubic-bezier(.2,.8,.2,1)",
      },
    },
  },
  plugins: [],
};
export default config;
