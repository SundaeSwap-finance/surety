declare module "*.lean" {
  const text: string;
  export default text;
}

declare module "*.md" {
  const text: string;
  export default text;
}

declare module "*.toml" {
  const text: string;
  export default text;
}

declare module "*.txt" {
  const text: string;
  export default text;
}

declare module "*.wasm" {
  const path: string;
  export default path;
}

declare module "*/worker.js" {
  const path: string;
  export default path;
}

declare module "*/browser.js" {
  const text: string;
  export default text;
}
