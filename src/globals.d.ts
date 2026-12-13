declare module '*.css' {
  const css: string;
  export default css;
}

// Not yet in TypeScript's DOM types (Chrome 135+).
interface FocusOptions {
  focusVisible?: boolean;
}
