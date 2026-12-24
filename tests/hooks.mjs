// De broncode importeert zonder extensie, zoals Vite dat wil. Node kent dat
// niet, dus vullen we hier ".ts" aan. Zo is er geen testpakket nodig.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\.?\//.test(specifier) && !/\.(ts|mjs|js|json)$/.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});
