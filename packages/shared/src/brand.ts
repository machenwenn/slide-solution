// Brand name displayed in the UI. Driven by NEXT_PUBLIC_APP_NAME (see .env) so
// the product can be renamed later without touching code: the definitive brand
// only ever changes in environment configuration, never in source files.
export const APP_NAME: string =
  process.env.NEXT_PUBLIC_APP_NAME ?? "Slide Solution";
