/**
 * Fitness Committee — Core Deterministic Engine (ES Module)
 * Shared across Node tests, GitHub Pages offline PWA, and Google Apps Script nightly trigger.
 * Zero external runtime dependencies. Zero liquid milk. Always cooked weights for UI display.
 */

export function roundTo(val, step = 1) {
  return Math.round(val / step) * step;
}

export function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
}

/**
 * 1. Initial Calorie & Macro Targets from Renpho History
 * Grounded in Siedler et al. (2023) RENPHO 4C validation (TE = 7.2%),
 * Mifflin-St Jeor (1990), Katch-McArdle / Cunningham (1991),
 * Murphy & Koehler (2022), Morton (2018), Whittaker & Wu (2021).
 */
export function initialTargetsFromRenpho(readings, profile) {
  const { heightCm = 165, age = 31, sex = 'male', fallbackWeightKg = 69, pal = 1.50, deficitKcal = 350 } = profile;

  const valid = (readings || []).filter(r => typeof r.kg === 'number' && r.kg > 35 && r.kg < 200);
  const recent = valid.slice(-14);

  let weightKg = fallbackWeightKg;
  let bfPct = null;
  let usedReadings = 0;

  if (recent.length > 0) {
    const rawMedW = median(recent.map(r => r.kg));
    const bfVals = recent.filter(r => typeof r.bfPct === 'number' && r.bfPct > 5 && r.bfPct < 55).map(r => r.bfPct);
    const rawMedBf = bfVals.length ? median(bfVals) : null;

    // Reject obvious outliers (>1.5 kg or >3.0 pp from median)
    const clean = recent.filter(r => {
      if (Math.abs(r.kg - rawMedW) > 1.5) return false;
      if (rawMedBf !== null && typeof r.bfPct === 'number' && Math.abs(r.bfPct - rawMedBf) > 3.0) return false;
      return true;
    });

    if (clean.length > 0) {
      weightKg = Number(median(clean.map(r => r.kg)).toFixed(2));
      const cleanBf = clean.filter(r => typeof r.bfPct === 'number').map(r => r.bfPct);
      if (cleanBf.length > 0) bfPct = Number(median(cleanBf).toFixed(1));
      usedReadings = clean.length;
    }
  }

  const rmrMsj = sex === 'female'
    ? 10 * weightKg + 6.25 * heightCm - 5 * age - 161
    : 10 * weightKg + 6.25 * heightCm - 5 * age + 5;

  let rmrKm = null;
  let ffmKg = Number((weightKg * 0.79).toFixed(2)); // default ~21% BF assumption if no BIA
  let blendRule = '100% MSJ (sem histórico BIA suficiente)';
  let rmrInit = rmrMsj;
  let biaWarning = null;

  if (bfPct !== null && usedReadings >= 5 && bfPct >= 10 && bfPct <= 30) {
    ffmKg = Number((weightKg * (1 - bfPct / 100)).toFixed(2));
    rmrKm = 370 + 21.6 * ffmKg;
    const divergence = Math.abs(rmrKm - rmrMsj) / rmrMsj;

    if (divergence <= 0.08) {
      rmrInit = 0.60 * rmrMsj + 0.40 * rmrKm;
      blendRule = '60/40 MSJ/Katch-McArdle (coerente ≤8%)';
    } else if (divergence <= 0.12) {
      rmrInit = 0.80 * rmrMsj + 0.20 * rmrKm;
      blendRule = '80/20 MSJ/Katch-McArdle (divergência 8–12%)';
      biaWarning = `Divergência moderada (${(divergence * 100).toFixed(1)}%) entre BIA Renpho e Mifflin-St Jeor; peso reduzido na BIA.`;
    } else {
      rmrInit = rmrMsj;
      blendRule = '100% MSJ (divergência BIA >12%)';
      biaWarning = `Divergência elevada (${(divergence * 100).toFixed(1)}%) da balança BIA; ancorado em Mifflin-St Jeor até calibração adaptativa.`;
    }
  } else if (bfPct !== null && (bfPct < 10 || bfPct > 30)) {
    biaWarning = `Leitura %MG (${bfPct}%) fora do intervalo plausível [10–30%]; ancorado em Mifflin-St Jeor.`;
  }

  const tdeeEst = Math.round(rmrInit * pal);
  const cappedDeficit = Math.min(450, Math.max(200, deficitKcal));
  const eeeAvgKcal = 143; // ~4x/wk lifting (~250 kcal net/session averaged over 7 days)
  const eaFloorKcal = Math.round(30 * ffmKg + eeeAvgKcal);
  const floorKcal = Math.max(1500, Math.round(rmrMsj), eaFloorKcal);
  const targetKcal = Math.max(floorKcal, roundTo(tdeeEst - cappedDeficit, 10));

  const proteinG = Math.round(weightKg * 2.03); // ~140 g at 69 kg
  const proteinLowAppetiteFloorG = Math.round(weightKg * 1.60); // ~110 g (Morton 2018)
  const proteinEmergencyFloorG = Math.round(weightKg * 1.45); // ~100 g
  const fatG = Math.max(45, Math.round((targetKcal * 0.25) / 9)); // ~55 g; strict floor 45 g (Whittaker & Wu 2021)
  const carbsG = Math.max(80, Math.round((targetKcal - proteinG * 4 - fatG * 9) / 4));

  return {
    weightKg,
    bfPct,
    ffmKg,
    usedReadings,
    rmrMsj: Math.round(rmrMsj),
    rmrKm: rmrKm !== null ? Math.round(rmrKm) : null,
    rmrInit: Math.round(rmrInit),
    blendRule,
    biaWarning,
    tdeeEst,
    eaFloorKcal,
    targetKcal,
    proteinG,
    proteinLowAppetiteFloorG,
    proteinEmergencyFloorG,
    fatG,
    fatStrictFloorG: 45,
    carbsG
  };
}

/**
 * 2. Continuous-Time Gap-Aware EWMA Trend Weight + 21-day OLS Adaptive TDEE
 */
export function computeGapAwareEWMA(weights, tauDays = 9.5, maxJumpKg = 2.5) {
  if (!weights || !weights.length) return [];
  const sorted = [...weights].sort((a, b) => a.day - b.day);
  const out = [];
  let trend = sorted[0].kg;
  let prevDay = sorted[0].day;

  for (let i = 0; i < sorted.length; i++) {
    const { day, kg } = sorted[i];
    if (i > 0) {
      const dt = Math.max(0.01, day - prevDay);
      const next = sorted[i + 1];
      const isIsolatedSpike =
        Math.abs(kg - trend) > maxJumpKg &&
        (!next || Math.abs(next.kg - trend) <= maxJumpKg);
      if (isIsolatedSpike) continue;

      const alpha = 1 - Math.exp(-dt / tauDays);
      trend = alpha * kg + (1 - alpha) * trend;
      prevDay = day;
    }
    out.push({ day, kg, trend: Number(trend.toFixed(3)) });
  }
  return out;
}

export function olsSlopeKgPerDay(points) {
  const n = points.length;
  if (n < 2) return null;
  let sumX = 0, sumY = 0;
  for (const p of points) { sumX += p.day; sumY += p.kg; }
  const meanX = sumX / n, meanY = sumY / n;
  let num = 0, den = 0;
  for (const p of points) {
    const dx = p.day - meanX;
    num += dx * (p.kg - meanY);
    den += dx * dx;
  }
  return den > 0 ? num / den : null;
}

export function updateAdaptiveNutrition(weights, intakes, state, opts = {}) {
  const {
    windowDays = 21,
    minWeightObs = 10,
    minIntakeDays = 14,
    kcalPerKg = 7700,
    tdeeAlpha = 0.30,
    deadbandKcal = 50,
    weeklyCapKcal = 100,
    eaFloorPerKgFFM = 30,
    recompGuard = false
  } = opts;

  const ewma = computeGapAwareEWMA(weights);
  if (!ewma.length) return { ...state, status: 'insufficient_data' };

  const latestDay = ewma[ewma.length - 1].day;
  const startDay = latestDay - windowDays;

  const winWeights = ewma.filter(p => p.day >= startDay);
  const winIntakes = (intakes || []).filter(
    d => d.day >= startDay && d.day <= latestDay && d.reliable !== false && d.kcal > 500
  );

  if (winWeights.length < minWeightObs || winIntakes.length < minIntakeDays) {
    return {
      ...state,
      trendKg: Number(ewma[ewma.length - 1].trend.toFixed(2)),
      status: 'waiting_for_window',
      counts: { weights: winWeights.length, intakes: winIntakes.length }
    };
  }

  const slopeKgDay = olsSlopeKgPerDay(winWeights);
  const avgIntake = winIntakes.reduce((s, d) => s + d.kcal, 0) / winIntakes.length;
  const currentTrendKg = ewma[ewma.length - 1].trend;

  const rawTdee = avgIntake - kcalPerKg * slopeKgDay;
  const clampedRaw = Math.max(state.tdeeEst - 500, Math.min(state.tdeeEst + 500, rawTdee));
  const newTdee = (1 - tdeeAlpha) * state.tdeeEst + tdeeAlpha * clampedRaw;

  const targetLossPct = state.targetLossPctWk ?? 0.005;
  const desiredDeficit = Math.min(450, (currentTrendKg * targetLossPct * kcalPerKg) / 7);
  const idealTarget = newTdee - desiredDeficit;

  let delta = idealTarget - state.targetKcal;
  if (Math.abs(delta) < deadbandKcal) delta = 0;
  if (recompGuard && delta < 0) delta = 0;
  delta = Math.max(-weeklyCapKcal, Math.min(weeklyCapKcal, delta));

  const eaFloorKcal = Math.round(eaFloorPerKgFFM * state.ffmKg + (state.eeeAvgKcal ?? 143));
  const hardFloor = Math.max(1500, state.rmrMsj ?? 1571, eaFloorKcal);
  const rawNextTarget = roundTo(state.targetKcal + delta, 10);
  const nextTarget = Math.max(hardFloor, rawNextTarget);

  return {
    ...state,
    trendKg: Number(currentTrendKg.toFixed(2)),
    slopeKgPerWeek: Number((slopeKgDay * 7).toFixed(3)),
    avgIntake21d: Math.round(avgIntake),
    rawTdee: Math.round(rawTdee),
    tdeeEst: Math.round(newTdee),
    eaFloorKcal,
    targetKcal: nextTarget,
    hitEaFloor: rawNextTarget < hardFloor,
    recompGuardActive: recompGuard && (idealTarget - state.targetKcal < -deadbandKcal),
    lastUpdateDay: latestDay,
    status: 'updated'
  };
}

/**
 * 3. Deterministic Constrained Macro Solver (always outputs COOKED display weights)
 * Solves exact raw grams of protein + carb (+ fixed spray & flavor) to hit kcal & protein targets.
 */
export function solveMealGrams(proteinIng, carbIng, flavor, targets, methodOverride = null) {
  const { targetKcal = 560, targetProt = 42, maxFat = 22 } = targets;
  const sprayKcal = 16, sprayFat = 1.8; // ~2g olive oil spray
  const flvKcal = flavor ? flavor.kcal_per_serving : 0;
  const flvP = flavor ? flavor.p : 0;
  const flvC = flavor ? flavor.c : 0;
  const flvF = flavor ? flavor.f : 0;

  const [pMin, pMax] = proteinIng.bounds_raw_g || [120, 260];
  const [cMin, cMax] = carbIng.bounds_raw_g || [45, 250];

  let best = null;
  let bestLoss = Infinity;

  // Fine deterministic 2D search (step 5 g raw -> ~25x30 = 750 evals, <0.2 ms, guaranteed feasible)
  for (let pRaw = pMin; pRaw <= pMax; pRaw += 5) {
    const pKcal = (proteinIng.kcal * pRaw) / 100;
    const pProt = (proteinIng.p * pRaw) / 100;
    const pCarb = (proteinIng.c * pRaw) / 100;
    const pFat = (proteinIng.f * pRaw) / 100;

    for (let cRaw = cMin; cRaw <= cMax; cRaw += 5) {
      const kcal = pKcal + (carbIng.kcal * cRaw) / 100 + flvKcal + sprayKcal;
      const prot = pProt + (carbIng.p * cRaw) / 100 + flvP;
      const carbs = pCarb + (carbIng.c * cRaw) / 100 + flvC;
      const fat = pFat + (carbIng.f * cRaw) / 100 + flvF + sprayFat;

      const kcalErr = Math.abs(kcal - targetKcal) / targetKcal;
      const protDef = Math.max(0, targetProt - prot) / targetProt;
      const fatOver = Math.max(0, fat - maxFat) / maxFat;
      const loss = 10 * kcalErr + 25 * protDef + 5 * fatOver;

      if (loss < bestLoss) {
        bestLoss = loss;
        best = { pRaw, cRaw, kcal, prot, carbs, fat };
      }
    }
  }

  const pMethod = methodOverride && proteinIng.yield_by_method?.[methodOverride]
    ? methodOverride
    : proteinIng.default_method;
  const pYield = proteinIng.yield_by_method?.[pMethod] ?? 1.0;
  const cYield = carbIng.yield_by_method?.[carbIng.default_method] ?? 1.0;

  const pCookedG = Math.max(50, roundTo(best.pRaw * pYield, 5));
  const cCookedG = Math.max(50, roundTo(best.cRaw * cYield, 5));

  return {
    protein: {
      id: proteinIng.id,
      name: proteinIng.name,
      cooked_g: pCookedG,
      raw_g: best.pRaw,
      yield_factor: pYield,
      method: pMethod,
      show_raw_note: Math.abs(pYield - 1.0) > 0.05
    },
    carb: {
      id: carbIng.id,
      name: carbIng.name,
      cooked_g: cCookedG,
      raw_g: best.cRaw,
      yield_factor: cYield,
      method: carbIng.default_method,
      show_raw_note: Math.abs(cYield - 1.0) > 0.05
    },
    macros: {
      kcal: Math.round(best.kcal),
      p: Math.round(best.prot),
      c: Math.round(best.carbs),
      f: Math.round(best.fat)
    }
  };
}

function shortName(name) {
  return name.split('(')[0].trim();
}

/**
 * 4. Dynamic Appetizing Recipe Generator (Mode 1: "Sugere-me hoje" & Mode 2: "Escolher ingredientes")
 * Zero liquid milk, 5-day anti-repeat penalty, 2-portion moist-reheat safeguard, ALWAYS cooked weights.
 */
export function generateAppetizingRecipes(pantryIds, catalogData, flavorData, opts = {}) {
  const {
    selectedIds = [],
    history = [], // [{ daysAgo: 1..5, proteinId, flavorId, carbId }]
    targets = { targetKcal: 560, targetProt: 42, maxFat: 22 },
    batch2x = true,
    limit = 6
  } = opts;

  const pantrySet = new Set(pantryIds || []);
  const selectedSet = new Set(selectedIds || []);
  const byId = Object.fromEntries(catalogData.ingredients.map(i => [i.id, i]));

  // Hard filter: NEVER liquid milk
  const allowedPool = catalogData.ingredients.filter(i => !i.contains_liquid_milk);
  const availProteins = allowedPool.filter(i => i.role === 'protein' && (pantrySet.has(i.id) || selectedSet.has(i.id)));
  const availCarbs = allowedPool.filter(i => i.role === 'carb' && (pantrySet.has(i.id) || selectedSet.has(i.id)));

  const candidates = [];
  const seenKeys = new Set();

  for (const tpl of flavorData.appetizing_templates) {
    if (batch2x && !tpl.batch_2x_safe) continue;

    for (const pIng of availProteins) {
      if (!tpl.allowed_proteins.includes(pIng.id)) continue;
      // Moist reheat safeguard: never dry air-fryer chicken breast for 2-portion lunch
      if (batch2x && tpl.method === 'airfryer_dry' && (pIng.reheat_dry_score ?? 1) < 0.7) continue;

      for (const cIng of availCarbs) {
        if (!tpl.requires_carbs.includes(cIng.id)) continue;

        // If Mode 2 (selectedIds provided), recipe must include all selected proteins/carbs (or at least match selected roles)
        if (selectedSet.size > 0) {
          const selProteins = [...selectedSet].filter(id => byId[id]?.role === 'protein');
          const selCarbs = [...selectedSet].filter(id => byId[id]?.role === 'carb');
          if (selProteins.length && !selProteins.includes(pIng.id)) continue;
          if (selCarbs.length && !selCarbs.includes(cIng.id)) continue;
        }

        const compatFlavors = flavorData.flavor_systems.filter(fl => fl.compatible_proteins.includes(pIng.id));
        for (const fl of compatFlavors) {
          const key = `${tpl.id}|${pIng.id}|${cIng.id}|${fl.id}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);

          // 5-day anti-repeat penalty
          let penalty = 0;
          for (const h of history) {
            if (h.daysAgo >= 1 && h.daysAgo <= 5) {
              const decay = 1 / h.daysAgo;
              if (h.proteinId === pIng.id) penalty += 1.0 * decay;
              if (h.flavorId === fl.id) penalty += 0.7 * decay;
              if (h.carbId === cIng.id) penalty += 0.3 * decay;
              if (h.proteinId === pIng.id && h.flavorId === fl.id) penalty += 1.5 * decay;
            }
          }

          const solved = solveMealGrams(pIng, cIng, fl, targets, tpl.method);
          const likingBonus = pIng.liking === 'love' ? 0.5 : pIng.liking === 'tolerate' ? -0.3 : 0.1;
          const score = 2.0 + likingBonus + (pIng.reheat_moisture_score ?? 0.8) - penalty;

          const title = tpl.title_pattern
            .replace('{protein_short}', shortName(pIng.name))
            .replace('{carb_short}', shortName(cIng.name))
            .replace('{flavor_name}', fl.name);

          candidates.push({
            id: key,
            templateId: tpl.id,
            title,
            tagline: tpl.tagline,
            prep_min: tpl.prep_min,
            batch_2x: batch2x,
            score: Number(score.toFixed(3)),
            protein: solved.protein,
            carb: solved.carb,
            flavor: {
              id: fl.id,
              name: fl.name,
              profile: fl.profile,
              ingredients_pt: fl.ingredients_pt,
              add_after_reheat: !!fl.add_after_reheat
            },
            macros: solved.macros,
            steps_pt: tpl.steps_pt,
            reheat_tip: batch2x
              ? 'Marmita de amanhã: 1 c. sopa de água no canto, tampa entreaberta, micro-ondas a 65% de potência (2×60 s).'
              : null
          });
        }
      }
    }
  }

  // Sort by score, then diversify so the top suggestions don't repeat the same protein back-to-back
  candidates.sort((a, b) => b.score - a.score);
  const picked = [];
  const usedProt = new Set();
  const usedTpl = new Set();

  for (const c of candidates) {
    if (picked.length >= limit) break;
    if (!usedProt.has(c.protein.id) && !usedTpl.has(c.templateId)) {
      picked.push(c);
      usedProt.add(c.protein.id);
      usedTpl.add(c.templateId);
    }
  }
  for (const c of candidates) {
    if (picked.length >= limit) break;
    if (!picked.includes(c)) picked.push(c);
  }

  // Also compute "unlock" suggestions: 1-2 missing ingredients that unlock new appetizing templates
  const unlockSuggestions = [];
  for (const ing of allowedPool) {
    if (pantrySet.has(ing.id) || (ing.role !== 'protein' && ing.role !== 'carb')) continue;
    if (ing.liking === 'love' || ing.liking === 'chain') {
      unlockSuggestions.push({
        id: ing.id,
        name: ing.name,
        store: ing.store,
        role: ing.role,
        isFoodChain: ing.liking === 'chain'
      });
    }
  }

  return {
    recipes: picked,
    unlockSuggestions: unlockSuggestions.slice(0, 4)
  };
}

/**
 * 5. Deterministic Validator for Gemini Creative Recipes (NEVER trusts LLM math or hallucinated IDs)
 */
export function validateAiRecipe(aiPayload, pantryIds, catalogData, flavorData, targets) {
  if (!aiPayload || typeof aiPayload !== 'object') {
    return { ok: false, error: 'INVALID_PAYLOAD' };
  }
  const pantrySet = new Set(pantryIds || []);
  const byId = Object.fromEntries(catalogData.ingredients.map(i => [i.id, i]));
  const ids = Array.isArray(aiPayload.ingredient_ids) ? aiPayload.ingredient_ids : [];

  if (ids.length < 2) return { ok: false, error: 'TOO_FEW_INGREDIENTS' };

  for (const id of ids) {
    if (!byId[id]) return { ok: false, error: `HALLUCINATED_INGREDIENT:${id}` };
    if (!pantrySet.has(id)) return { ok: false, error: `NOT_IN_PANTRY:${id}` };
    if (byId[id].contains_liquid_milk) return { ok: false, error: `FORBIDDEN_MILK:${id}` };
  }

  const proteinIng = ids.map(id => byId[id]).find(i => i.role === 'protein');
  const carbIng = ids.map(id => byId[id]).find(i => i.role === 'carb');
  if (!proteinIng || !carbIng) return { ok: false, error: 'MISSING_PROTEIN_OR_CARB' };

  const flavor = flavorData.flavor_systems.find(f => f.id === aiPayload.flavor_id)
    || flavorData.flavor_systems.find(f => f.compatible_proteins.includes(proteinIng.id))
    || flavorData.flavor_systems[0];

  const solved = solveMealGrams(proteinIng, carbIng, flavor, targets, aiPayload.method || null);

  return {
    ok: true,
    recipe: {
      id: `AI_${Date.now()}`,
      source: 'gemini_validated',
      title: String(aiPayload.title_pt || `${shortName(proteinIng.name)} com ${shortName(carbIng.name)}`),
      tagline: String(aiPayload.tagline_pt || 'Sugestão criativa ajustada aos teus macros'),
      prep_min: Math.min(20, Math.max(5, Number(aiPayload.prep_min) || 12)),
      protein: solved.protein,
      carb: solved.carb,
      flavor: { id: flavor.id, name: flavor.name, ingredients_pt: flavor.ingredients_pt },
      macros: solved.macros,
      steps_pt: Array.isArray(aiPayload.steps_pt) && aiPayload.steps_pt.length
        ? aiPayload.steps_pt.slice(0, 5).map(String)
        : ['Prepara os ingredientes segundo o método húmido indicado e divide em 2 doses iguais pelo peso cozinhado.']
    }
  };
}

/**
 * 6. Weekly Shopping Suggestions grouped by Matosinhos supermarket + 1 optional food chaining item
 */
export function suggestWeeklyShopping(pantryIds, catalogData) {
  const pantrySet = new Set(pantryIds || []);
  const missing = catalogData.ingredients.filter(i => !i.contains_liquid_milk && !pantrySet.has(i.id));

  const wantedProteins = catalogData.ingredients.filter(i => i.role === 'protein' && i.liking === 'love').slice(0, 4);
  const wantedCarbs = catalogData.ingredients.filter(i => i.role === 'carb' && (i.liking === 'love' || i.id === 'ING_WRAP_PROTEICO')).slice(0, 3);
  const wantedDairy = catalogData.ingredients.filter(i => i.role === 'snack_dairy').slice(0, 3);
  const wantedFruit = catalogData.ingredients.filter(i => i.role === 'fruit');
  const foodChainPick = catalogData.ingredients.find(i => i.liking === 'chain' && !pantrySet.has(i.id))
    || catalogData.ingredients.find(i => i.liking === 'chain');

  const combined = [...new Map([...wantedProteins, ...wantedCarbs, ...wantedDairy, ...wantedFruit].map(i => [i.id, i])).values()];
  const byStore = {};
  for (const item of combined) {
    const store = item.store || 'Todos';
    if (!byStore[store]) byStore[store] = [];
    byStore[store].push({
      id: item.id,
      name: item.name,
      inPantry: pantrySet.has(item.id),
      kcal: item.kcal,
      p: item.p,
      alert: item.alert || null
    });
  }

  return {
    byStore,
    missingCount: missing.length,
    foodChainingWeekly: foodChainPick ? {
      id: foodChainPick.id,
      name: foodChainPick.name,
      store: foodChainPick.store,
      note: 'Experiência opcional da semana (1 alteração sensorial de cada vez — sem pressão!).'
    } : null,
    snackMonotonyTip: 'Regra Raynor (2006): mantém no máximo 1 snack doce/indulgente fixo e igual em casa (ex.: 2 bolachas de aveia com iogurte) — a repetição tira-lhe o apelo compulsivo.'
  };
}

/**
 * 7. Scar Phase Resolver & Next Workout Session Builder (Queue + Express + Block 1/2 + Double Progression)
 */
export function getScarPhase(dateStr, programData, manualOverride = null) {
  if (manualOverride && ['1', '2', '3', '4'].includes(String(manualOverride))) {
    return String(manualOverride);
  }
  const d = String(dateStr).slice(0, 10);
  const sd = programData.scar_dates;
  if (d <= sd.suture_removal_date) return '1';
  if (d < sd.phase3_start) return '2';
  if (d < sd.phase4_start) return '3';
  return '4';
}

export function computeDoubleProgression(lastSets, rule) {
  if (!lastSets || !lastSets.length) {
    return { action: 'baseline', suggestion: `Escolhe carga para ${rule.rep_min}–${rule.rep_max} reps (RIR ${rule.rir})` };
  }
  const working = lastSets.filter(s => s.reps > 0);
  if (!working.length) return { action: 'baseline', suggestion: 'Sem séries válidas anteriores' };

  const lastLoad = Math.max(...working.map(s => Number(s.kg) || 0));
  const allHitTop = working.length >= rule.sets && working.every(s => s.reps >= rule.rep_max);
  const allBelowMin = working.every(s => s.reps < rule.rep_min);

  if (allHitTop && lastLoad > 0) {
    const inc = rule.incrementKg ?? (lastLoad >= 60 ? 5 : 2.5);
    return {
      action: 'increase',
      nextKg: Number((lastLoad + inc).toFixed(1)),
      suggestion: `Sobe para ${(lastLoad + inc).toFixed(1)} kg (todas as séries bateram ${rule.rep_max} reps!)`
    };
  }
  if (allBelowMin && lastLoad > 5) {
    const dec = rule.incrementKg ?? 2.5;
    return {
      action: 'reduce',
      nextKg: Math.max(0, Number((lastLoad - dec).toFixed(1))),
      suggestion: `Ajusta para ${Math.max(0, lastLoad - dec).toFixed(1)} kg para voltar a ${rule.rep_min}–${rule.rep_max} reps`
    };
  }
  return {
    action: 'hold_push_reps',
    nextKg: lastLoad,
    suggestion: `Mantém ${lastLoad} kg e tenta +1 rep em pelo menos 1 série`
  };
}

export function getNextWorkoutSession(queueIndex, programData, opts = {}) {
  const {
    dateStr = '2026-12-02',
    scarOverride = null,
    tiredMode = false,
    block = 1,
    exerciseHistory = {} // { exId: [{ kg, reps }, ...] }
  } = opts;

  const phase = getScarPhase(dateStr, programData, scarOverride);
  const phaseInfo = programData.scar_phases[phase];
  const order = programData.queue_order;
  const sessionKey = order[((queueIndex % order.length) + order.length) % order.length];
  const sessionDef = programData.sessions[sessionKey];

  if (phase === '1') {
    return {
      sessionKey,
      title: sessionDef.title,
      phase,
      phaseInfo,
      isRestDay: true,
      tiredMode,
      durationMin: 0,
      exercises: [],
      omitted: []
    };
  }

  const rawList = tiredMode ? sessionDef.express : sessionDef.normal;
  const resolved = [];
  const omitted = [];
  const seenEx = new Set();

  for (const item of rawList) {
    let exId = item.ex;
    let exDef = programData.exercises[exId];
    if (!exDef) continue;

    const rule = exDef.scar_rules?.[phase] || { action: 'allow' };
    let scarNote = rule.note || null;
    let wasReplaced = false;

    if (rule.action === 'omit') {
      omitted.push({ id: exId, name_pt: exDef.name_pt, reason: rule.reason || 'Bloqueado na fase atual da cicatriz.' });
      continue;
    }
    if (rule.action === 'replace' && rule.replace_with && programData.exercises[rule.replace_with]) {
      exId = rule.replace_with;
      exDef = programData.exercises[exId];
      wasReplaced = true;
    }

    if (seenEx.has(exId)) continue;
    seenEx.add(exId);

    const useBlock2 = block >= 2 && !wasReplaced && exDef.block2_alt && phase === '4';
    const displayNamePt = useBlock2 ? exDef.block2_alt.name_pt : exDef.name_pt;
    const displayNameEn = useBlock2 ? exDef.block2_alt.name_en : exDef.name_en;
    const mediaId = useBlock2 ? exDef.block2_alt.media_id : exDef.media_id;

    const prog = computeDoubleProgression(exerciseHistory[exId], item);

    resolved.push({
      id: exId,
      originalId: item.ex,
      name_pt: displayNamePt,
      name_en: displayNameEn,
      muscle: exDef.muscle,
      media_id: mediaId,
      images: [`assets/exercises/${mediaId}/0.jpg`, `assets/exercises/${mediaId}/1.jpg`],
      sets: item.sets,
      rep_min: item.rep_min,
      rep_max: item.rep_max,
      rir: phase === '3' && rule.action === 'modify' ? '3–4' : item.rir,
      rest_s: item.rest_s,
      superset: item.superset || null,
      steps_pt: exDef.steps_pt,
      scarNote,
      wasReplaced,
      progression: prog
    });
  }

  return {
    sessionKey,
    title: sessionDef.title,
    phase,
    phaseInfo,
    isRestDay: false,
    tiredMode,
    durationMin: tiredMode ? sessionDef.duration_express_min : sessionDef.duration_normal_min,
    exercises: resolved,
    omitted
  };
}

/**
 * 8. Reactive Deload (Coleman 2024) & Extraordinary Committee Session Triggers
 */
export function evaluateTriggers(metrics) {
  const alerts = [];
  let deloadSignals = 0;

  if ((metrics.stagnantWeeks ?? 0) >= 3 && !metrics.waistShrinking) {
    alerts.push({ code: 'WEIGHT_PLATEAU_3W', severity: 'medium', msg: 'Peso parado há ≥3 semanas sem redução de cintura — convocar revisão de nutrição/NEAT.' });
  }
  if (typeof metrics.adherencePct === 'number' && metrics.adherencePct < 60) {
    alerts.push({ code: 'LOW_ADHERENCE', severity: 'high', msg: `Adesão semanal em ${metrics.adherencePct}% (<60%) — simplificar plano e ativar Plano B.` });
  }
  if ((metrics.consecutiveLiftFailures ?? 0) >= 2) {
    deloadSignals++;
    alerts.push({ code: 'LIFT_STALL_2X', severity: 'medium', msg: '2 falhas/regressões seguidas em exercício-âncora.' });
  }
  if ((metrics.shortSleepDays5d ?? 0) >= 5) {
    deloadSignals++;
    alerts.push({ code: 'SLEEP_DEBT_5D', severity: 'high', msg: 'Sono <6 h durante 5 dias seguidos — prioridade máxima ao protocolo circadiano.' });
  }
  if (metrics.jointPainPersistent) {
    deloadSignals++;
  }
  if ((metrics.scarDiscomfort ?? 0) > 0) {
    alerts.push({ code: 'SCAR_DISCOMFORT', severity: 'critical', msg: 'Desconforto na cicatriz reportado (>0/10) — recuar fase de treino e consultar médico se persistir.' });
  }
  if ((metrics.lowMoodDays ?? 0) >= 14) {
    alerts.push({ code: 'WELLBEING_CHECK_14D', severity: 'care', msg: 'Humor baixo persistente há ≥2 semanas — sugerir com calma contacto com Médico de Família, Psicólogo OPP ou SNS 24 (808 24 24 24, opção 4).' });
  }

  return {
    alerts,
    triggerDeload: deloadSignals >= 2,
    triggerExtraordinaryCommittee: alerts.some(a => a.severity === 'high' || a.severity === 'critical') || alerts.length >= 2
  };
}

/**
 * 9. Renpho Health CSV Parser (supports standard Renpho Health export headers in EN/PT)
 */
export function parseRenphoCsv(csvText) {
  const lines = String(csvText || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const delim = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const headers = lines[0].split(delim).map(h => h.replace(/^"|"$/g, '').trim().toLowerCase());

  const findCol = (patterns) => headers.findIndex(h => patterns.some(p => h.includes(p)));
  const dateCol = findCol(['time of measurement', 'date', 'data', 'timestamp']);
  const weightCol = findCol(['weight', 'peso']);
  const bfCol = findCol(['body fat', 'gordura', 'bf%']);
  const muscleCol = findCol(['muscle', 'músculo', 'muscular']);
  const bmrCol = findCol(['bmr', 'basal']);

  if (weightCol < 0) return [];

  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(delim).map(c => c.replace(/^"|"$/g, '').trim());
    const wRaw = (cols[weightCol] || '').replace(',', '.').replace(/[^0-9.]/g, '');
    const kg = parseFloat(wRaw);
    if (!Number.isFinite(kg) || kg < 35 || kg > 200) continue;

    const bfRaw = bfCol >= 0 ? (cols[bfCol] || '').replace(',', '.').replace(/[^0-9.]/g, '') : '';
    const bfPct = bfRaw ? parseFloat(bfRaw) : null;
    const muscleRaw = muscleCol >= 0 ? (cols[muscleCol] || '').replace(',', '.').replace(/[^0-9.]/g, '') : '';
    const bmrRaw = bmrCol >= 0 ? (cols[bmrCol] || '').replace(',', '.').replace(/[^0-9.]/g, '') : '';

    const rawDate = dateCol >= 0 ? cols[dateCol] : '';
    const parsedDate = Date.parse(rawDate);
    const isoDate = Number.isFinite(parsedDate)
      ? new Date(parsedDate).toISOString().slice(0, 10)
      : rawDate.slice(0, 10);

    rows.push({
      date: isoDate,
      day: Number.isFinite(parsedDate) ? Math.floor(parsedDate / 86400000) : i,
      kg: Number(kg.toFixed(2)),
      bfPct: Number.isFinite(bfPct) ? Number(bfPct.toFixed(1)) : null,
      muscleKg: muscleRaw && Number.isFinite(parseFloat(muscleRaw)) ? Number(parseFloat(muscleRaw).toFixed(2)) : null,
      bmrScale: bmrRaw && Number.isFinite(parseFloat(bmrRaw)) ? Math.round(parseFloat(bmrRaw)) : null
    });
  }

  return rows.sort((a, b) => a.day - b.day);
}
