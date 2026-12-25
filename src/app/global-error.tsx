"use client";

import { RouteError, type RouteErrorProps } from "@/components/route-error";

// This document replaces the root layout and cannot depend on globals.css.
// style-src permits inline CSS. These are existing Blueprint tokens and fonts.
const fallbackStyles = `
  html {
    color-scheme: light dark;
    --background: #f7f9fd;
    --foreground: #17213a;
    --brand: #1f4fcf;
    --line-soft: rgba(31, 79, 207, 0.18);
    background: var(--background);
    color: var(--foreground);
    font-family: ui-sans-serif, system-ui, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    html {
      --background: #11151d;
      --foreground: #eef3f8;
      --brand: #8fb0f4;
      --line-soft: rgba(202, 214, 231, 0.18);
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; }
  .route-error { width: 100%; max-width: 42rem; margin: 0 auto; padding: 3rem 1rem; }
  .route-error > div { border: 1px solid var(--line-soft); border-radius: 0.9rem; padding: 1.5rem; }
  h1 { margin: 0 0 1.5rem; font-size: 2rem; line-height: 1.15; }
  p { margin: 0 0 1.5rem; line-height: 1.6; overflow-wrap: anywhere; }
  .route-error > div > div { display: flex; flex-wrap: wrap; gap: 0.75rem; }
  button, a { display: inline-block; padding: 0.75rem 1rem; border: 1px solid var(--brand);
    border-radius: 0.5rem; background: var(--background); color: var(--brand);
    font: inherit; font-weight: 600; text-decoration: none; cursor: pointer; }
  :focus-visible { outline: 2px solid var(--brand); outline-offset: 3px; }
`;

export default function GlobalError(props: RouteErrorProps) {
  return (
    <html lang="en">
      <head>
        <title>Something went wrong | Workflow Blueprint</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{fallbackStyles}</style>
      </head>
      <body>
        <RouteError {...props} destination="/" />
      </body>
    </html>
  );
}
