# The website

Left is private, right is what everyone can see. `src/components/` has the two sides, `src/lib/pass.ts` has the small rules, `src/midnight/` talks to the contract.

```bash
npm run compile                        # from the main folder first, the page needs the proving keys
npm run test:unit --workspace ui
npm run site                           # builds it into ui/dist
```
