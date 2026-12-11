import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      ".output",
      ".vinxi",
      // Build output from `VERCEL=1 bun run build` (the Vercel preset, which
      // CLAUDE.md suggests running locally to check a deploy) and from the
      // default Cloudflare preset. Both are gitignored but were NOT ignored
      // here, so linting after a local Vercel build crawled ~95 MB of bundled
      // server code and appeared to hang.
      ".vercel",
      ".wrangler",
      // The Android/iOS projects: Gradle and Xcode copy Capacitor's bundled JS
      // into their build folders, and none of it is ours to lint.
      "android",
      "ios",
      // Agent tooling. Claude Code creates worktrees at .claude/worktrees/<name>
      // -- each one a complete second checkout of this repo, often with its own
      // .vercel build output. `eslint .` in the main checkout linted every one
      // of them as well as the real source, and appeared to hang. Nothing under
      // .claude is app code.
      ".claude",
      // Generated Supabase types. These are replaced wholesale by the type
      // generator (and, for the two integrations/supabase copies, by Lovable),
      // so formatting them only survives until the next regeneration.
      "src/integrations/supabase/types.ts",
      "src/integrations/supabase/previewAuthStorage.ts",
      "src/lib/integrations/supabase/types.ts",
      "src/lib/integrations/my-supabase/types.ts",
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
            {
              name: "mediabunny",
              importNames: [
                "QUALITY_VERY_LOW",
                "QUALITY_LOW",
                "QUALITY_MEDIUM",
                "QUALITY_HIGH",
                "QUALITY_VERY_HIGH",
                "getFirstEncodableVideoCodec",
                "getFirstEncodableAudioCodec",
              ],
              message:
                "Use EXPORT_QUALITY / pickVideoCodec / pickAudioCodec from @/lib/codec-pick. The presets ask for quantizer encoding first, which iOS Safari throws at ('Couldn't make your video').",
            },
          ],
        },
      ],
      // package.json declares "sideEffects": false, so the production build
      // DROPS a bare `import "./x"` of our own code: the iPhone video fix
      // (encoder-guard.ts) passed every check and never shipped. Import a
      // named function and call it instead. Stylesheets are exempt.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ImportDeclaration[specifiers.length=0][source.value=/^(@\\/|\\.{1,2}\\/)(?!.*\\.css$)/]",
          message:
            "The build drops bare imports of our own modules (package.json sideEffects:false). Import a named export and call it.",
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  {
    // The one place allowed to call mediabunny's codec checks and presets.
    files: ["src/lib/codec-pick.ts"],
    rules: { "no-restricted-imports": "off" },
  },
  eslintPluginPrettier,
);
