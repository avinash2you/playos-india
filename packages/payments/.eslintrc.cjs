/** @type {import("eslint").Linter.Config} */
module.exports = {
  extends: ["../../.eslintrc.cjs"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: ["@playos/db*", "@playos/ui*", "@playos/web*"],
            message:
              "packages/payments must remain isolated behind PaymentProvider without importing db, ui, or web.",
          },
        ],
      },
    ],
  },
};
