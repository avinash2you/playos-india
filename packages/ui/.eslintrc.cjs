/** @type {import("eslint").Linter.Config} */
module.exports = {
  extends: ["../../.eslintrc.cjs"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: ["@playos/db*", "@playos/payments*", "@playos/web*"],
            message:
              "packages/ui must remain strictly decoupled from database, payment gateway, and app layers.",
          },
        ],
      },
    ],
  },
};
