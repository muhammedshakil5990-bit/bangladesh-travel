'use strict';
/* Generate the ESM copy of the shared logic for Cloudflare Pages
 * Functions (functions/_shared/logic.js) from public/js/logic.js, the
 * single source. Run after editing logic.js:
 *   node scripts/generate-logic-esm.js
 * tests/logic.test.js regenerates in memory and byte-compares, so a
 * stale copy fails the test suite instead of drifting silently. */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'public', 'js', 'logic.js');
const OUT = path.join(ROOT, 'functions', '_shared', 'logic.js');

function buildEsm(source) {
  return '/* GENERATED from public/js/logic.js by scripts/generate-logic-esm.js\n'
    + '   — do not edit by hand. Edit logic.js, then regenerate. */\n'
    + source
    + '\nconst TravelLogic = globalThis.TravelLogic;\n'
    + 'export default TravelLogic;\n'
    + 'export const { STATUS_VALUES, statusKind, isClosed, isCaution, isOpen,\n'
    + '  validateSpotStatus, statusLabelBn, statusCheckedLabelBn, checkedLabelBn,\n'
    + '  BUDGET_OPTIONS, normalizeSearchText, spotAliases, spotSearchFields,\n'
    + '  spotMatchesSearch, searchSpots, editDistance, searchSuggestions,\n'
    + '  budgetWithin, DURATION_KINDS, durationLabel, groupSizeLabel, budgetBasis,\n'
    + '  budgetBasisSentence, dhakaEstimate,\n'
    + '  popularRank, sortGuideSpots, filterGuideSpots, recommend,\n'
    + '  imgUrl, imgSrcset, photoKey,\n'
    + '  SHARED, personRef, resolvePersonRef, personRefLabel, settleCalc }\n'
    + '  = TravelLogic;\n';
}

function main() {
  const out = buildEsm(fs.readFileSync(SRC, 'utf8'));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const before = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : null;
  if (before !== out) fs.writeFileSync(OUT, out);
  console.log(`generate-logic-esm: functions/_shared/logic.js `
    + (before === out ? 'unchanged' : 'updated'));
}

if (require.main === module) main();
module.exports = { buildEsm, SRC, OUT };
