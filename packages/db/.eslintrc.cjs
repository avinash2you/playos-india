/** @type {import("eslint").Linter.Config} */
module.exports = {
  extends: ["../../.eslintrc.cjs"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: ["@playos/ui*", "@playos/payments*", "@playos/web*"],
            message:
              "packages/db must not import UI, payments, or web app modules.",
          },
        ],
      },
    ],
  },
};
