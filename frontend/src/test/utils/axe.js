import { configureAxe } from "vitest-axe";

/**
 * axe for jsdom: `color-contrast` needs real layout (checked by the token
 * contrast unit test and manually), `region` is meaningless for components
 * rendered outside the app shell.
 */
export const axe = configureAxe({
  rules: {
    "color-contrast": { enabled: false },
  },
});

export const axeComponent = configureAxe({
  rules: {
    "color-contrast": { enabled: false },
    region: { enabled: false },
  },
});
