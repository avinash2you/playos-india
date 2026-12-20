/** @type {import("eslint").Linter.Config} */
module.exports = {
  extends: ["../../.eslintrc.cjs"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: ["@playos/db*", "@playos/payments*", "@playos/ui*", "@playos/web*"],
            message:
              "packages/validators must remain dependency-free from other workspace packages.",
          },
        ],
      },
    ],
  },
};
