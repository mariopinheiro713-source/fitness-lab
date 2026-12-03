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
    quickOnly = false,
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
    if (quickOnly && tpl.prep_min > 15) continue;

    for (const pIng of availProteins) {
      if (!tpl.allowed_proteins.includes(pIng.id)) continue;
      if (batch2x && tpl.method === 'airfryer_dry' && (pIng.reheat_dry_score ?? 1) < 0.7) continue;

      for (const cIng of availCarbs) {
        if (!tpl.requires_carbs.includes(cIng.id)) continue;

        if (selectedSet.size > 0) {
          const selProteins = [...selectedSet].filter(id => byId[id]?.role === 'protein');
          const selCarbs = [...selectedSet].filter(id => byId[id]?.role === 'carb');
          if (selProteins.length && !selProteins.includes(pIng.id)) continue;
          if (selCarbs.length && !selCarbs.includes(cIng.id)) continue;
        }

        const compatFlavors = flavorData.flavor_systems.filter(fl => fl.compatible_proteins.includes(pIng.id));
        if (!compatFlavors.length) continue;

        const compatFlavorBriefs = compatFlavors.map(f => ({
          id: f.id,
          name: f.name,
          profile: f.profile,
          kcal_per_serving: f.kcal_per_serving,
          p: f.p || 0,
          c: f.c || 0,
          f: f.f || 0,
          ingredients_pt: f.ingredients_pt,
          prep_steps_pt: f.prep_steps_pt || [],
          add_after_reheat: !!f.add_after_reheat
        }));

        // Strictly deduplicate by dish (template + protein + carb) — all compatible sauces live inside the single recipe selector!
        const dishKey = `${tpl.id}|${pIng.id}|${cIng.id}`;
        if (seenKeys.has(dishKey)) continue;
        seenKeys.add(dishKey);

        // Pick best-scoring default flavor for this dish based on recent history
        let bestFl = compatFlavors[0];
        let bestScore = -Infinity;
        for (const fl of compatFlavors) {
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
          const likingBonus = pIng.liking === 'love' ? 0.5 : pIng.liking === 'tolerate' ? -0.3 : 0.1;
          const sc = 2.0 + likingBonus + (pIng.reheat_moisture_score ?? 0.8) - penalty;
          if (sc > bestScore) {
            bestScore = sc;
            bestFl = fl;
          }
        }

        const solved = solveMealGrams(pIng, cIng, bestFl, targets, tpl.method);
        const title = tpl.title_pattern
          .replace(' com {flavor_name}', '')
          .replace(' ({flavor_name})', '')
          .replace('{protein_short}', shortName(pIng.name))
          .replace('{carb_short}', shortName(cIng.name))
          .replace('{flavor_name}', bestFl.name);

        candidates.push({
          id: dishKey,
          source: 'dynamic_solver',
          templateId: tpl.id,
          image: tpl.image || 'assets/recipes/wok.jpg',
          style_tag: 'À tua medida',
          title,
          tagline: tpl.tagline,
          prep_min: tpl.prep_min,
          batch_2x: batch2x,
          score: Number(bestScore.toFixed(3)),
          protein: solved.protein,
          carb: solved.carb,
          flavor: {
            id: bestFl.id,
            name: bestFl.name,
            profile: bestFl.profile,
            kcal_per_serving: bestFl.kcal_per_serving,
            p: bestFl.p || 0,
            c: bestFl.c || 0,
            f: bestFl.f || 0,
            ingredients_pt: bestFl.ingredients_pt,
            prep_steps_pt: bestFl.prep_steps_pt || [],
            add_after_reheat: !!bestFl.add_after_reheat
          },
          compatibleFlavors: compatFlavorBriefs,
          macros: solved.macros,
          steps_pt: tpl.steps_pt,
          reheat_tip: batch2x
            ? 'Marmita de amanhã: 1 c. sopa de água no canto, tampa entreaberta, micro-ondas a 65% de potência (2×60 s).'
            : null
        });
      }
    }
  }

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
    unlockSuggestions: unlockSuggestions.slice(0, 5)
  };
}

/**
 * 4b. Curated Viral & Portuguese Recipe Library Search + Live Sauce & Optional Extras Macro Recalculation
 */
export function computeRecipeMacrosWithFlavor(recipe, selectedFlavor, activeExtraIds = null) {
  const base = recipe?.macros || { kcal: 0, p: 0, c: 0, f: 0 };
  const defFlv = recipe?.flavor || { kcal_per_serving: 0, p: 0, c: 0, f: 0 };
  const curFlv = selectedFlavor || { kcal_per_serving: 0, p: 0, c: 0, f: 0 };

  let kcal = base.kcal - (defFlv.kcal_per_serving || 0) + (curFlv.kcal_per_serving || 0);
  let p = base.p - (defFlv.p || 0) + (curFlv.p || 0);
  let c = base.c - (defFlv.c || 0) + (curFlv.c || 0);
  let f = base.f - (defFlv.f || 0) + (curFlv.f || 0);

  const extras = Array.isArray(recipe?.optional_extras) ? recipe.optional_extras : [];
  if (extras.length && activeExtraIds !== null && activeExtraIds !== undefined) {
    const activeSet = activeExtraIds instanceof Set ? activeExtraIds : new Set(activeExtraIds);
    for (const ex of extras) {
      const defOn = !!ex.default_on;
      const curOn = activeSet.has(ex.id);
      if (defOn && !curOn) {
        kcal -= (ex.kcal || 0);
        p -= (ex.p || 0);
        c -= (ex.c || 0);
        f -= (ex.f || 0);
      } else if (!defOn && curOn) {
        kcal += (ex.kcal || 0);
        p += (ex.p || 0);
        c += (ex.c || 0);
        f += (ex.f || 0);
      }
    }
  }

  return {
    kcal: Math.max(0, Math.round(kcal)),
    p: Math.max(0, Math.round(p)),
    c: Math.max(0, Math.round(c)),
    f: Math.max(0, Math.round(f))
  };
}

export function searchCuratedRecipes(recipesLib, pantryIds, flavorData, opts = {}) {
  const {
    selectedIds = [],
    category = 'todas',
    quickOnly = false,
    query = '',
    limit = 160
  } = opts;

  const list = Array.isArray(recipesLib?.recipes) ? recipesLib.recipes : [];
  const pantrySet = new Set(pantryIds || []);
  const selectedArr = (selectedIds || []).filter(Boolean);
  const q = String(query || '').trim().toLowerCase();
  const flavorMap = Object.fromEntries((flavorData?.flavor_systems || []).map(f => [f.id, f]));

  const scored = [];
  for (const rec of list) {
    if (category && category !== 'todas' && rec.category !== category) continue;
    if (quickOnly && rec.prep_min > 15) continue;

    const reqIds = rec.ingredient_ids || [];
    if (selectedArr.length > 0) {
      const hasAnySelected = selectedArr.some(id => reqIds.includes(id));
      if (!hasAnySelected) continue;
    }

    if (q.length >= 2) {
      const hay = `${rec.title} ${rec.tagline} ${rec.style_tag || ''} ${(rec.ingredients_list_pt || []).join(' ')} ${(rec.optional_extras || []).map(e => e.label).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const matchedIds = reqIds.filter(id => pantrySet.has(id));
    const missingIds = reqIds.filter(id => !pantrySet.has(id));
    const matchPct = reqIds.length ? Math.round((matchedIds.length / reqIds.length) * 100) : 100;
    const selectedMatchCount = selectedArr.filter(id => reqIds.includes(id)).length;

    const compatFlavors = (rec.compatible_flavor_ids || [])
      .map(fid => flavorMap[fid])
      .filter(Boolean)
      .map(f => ({
        id: f.id,
        name: f.name,
        profile: f.profile,
        kcal_per_serving: f.kcal_per_serving,
        p: f.p || 0,
        c: f.c || 0,
        f: f.f || 0,
        ingredients_pt: f.ingredients_pt,
        prep_steps_pt: f.prep_steps_pt || [],
        add_after_reheat: !!f.add_after_reheat
      }));
    const defaultFlavor = compatFlavors.find(f => f.id === rec.default_flavor_id) || compatFlavors[0] || null;

    scored.push({
      ...rec,
      source: 'curated',
      matchPct,
      missingIds,
      selectedMatchCount,
      flavor: defaultFlavor,
      compatibleFlavors: compatFlavors
    });
  }

  scored.sort((a, b) => {
    if (b.selectedMatchCount !== a.selectedMatchCount) return b.selectedMatchCount - a.selectedMatchCount;
    if (b.matchPct !== a.matchPct) return b.matchPct - a.matchPct;
    return a.id.localeCompare(b.id);
  });

  return scored.slice(0, limit);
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

  const compatFlavors = flavorData.flavor_systems.filter(f => f.compatible_proteins.includes(proteinIng.id));
  const flavor = flavorData.flavor_systems.find(f => f.id === aiPayload.flavor_id)
    || compatFlavors[0]
    || flavorData.flavor_systems[0];

  const solved = solveMealGrams(proteinIng, carbIng, flavor, targets, aiPayload.method || null);

  return {
    ok: true,
    recipe: {
      id: `AI_${Date.now()}`,
      source: 'gemini_validated',
      image: 'assets/recipes/wok.jpg',
      style_tag: 'Sugestão Gemini',
      title: String(aiPayload.title_pt || `${shortName(proteinIng.name)} com ${shortName(carbIng.name)}`),
      tagline: String(aiPayload.tagline_pt || 'Sugestão criativa ajustada aos teus macros'),
      prep_min: Math.min(30, Math.max(5, Number(aiPayload.prep_min) || 14)),
      protein: solved.protein,
      carb: solved.carb,
      flavor: {
        id: flavor.id,
        name: flavor.name,
        profile: flavor.profile,
        ingredients_pt: flavor.ingredients_pt,
        prep_steps_pt: flavor.prep_steps_pt || []
      },
      compatibleFlavors: compatFlavors.map(f => ({
        id: f.id, name: f.name, profile: f.profile, kcal_per_serving: f.kcal_per_serving,
        ingredients_pt: f.ingredients_pt, prep_steps_pt: f.prep_steps_pt || []
      })),
      macros: solved.macros,
      steps_pt: Array.isArray(aiPayload.steps_pt) && aiPayload.steps_pt.length
        ? aiPayload.steps_pt.slice(0, 6).map(String)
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
    snackMonotonyTip: 'Regra Raynor (2006): manter 1 snack fixo e previsível no dia a dia (ex.: 1 pacote de 4 bolachas de aveia ou tosta mista de pão de mistura) reduz a fadiga de decisão e evita excessos.'
  };
}

/**
 * 7. Scar Phase Resolver, Epley e1RM, Double Progression & Next Workout Session Builder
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

export function computeEpleyE1rm(kg, reps) {
  const w = Number(kg) || 0;
  const r = Number(reps) || 0;
  if (w <= 0 || r <= 0) return 0;
  if (r === 1) return Number(w.toFixed(1));
  return Number((w * (1 + Math.min(r, 30) / 30)).toFixed(1));
}

export function computeSessionDurationMin(exercises, tiredMode = false) {
  if (!exercises || !exercises.length) return 0;
  const warmup = tiredMode ? 3 : 5;
  let totalSec = warmup * 60;
  for (let i = 0; i < exercises.length; i++) {
    const ex = exercises[i];
    const sets = Number(ex.sets) || 3;
    const rest = Number(ex.rest_s) || 75;
    const setWorkSec = 45;
    const effectiveRest = tiredMode && ex.superset ? Math.round(rest * 0.65) : rest;
    totalSec += sets * setWorkSec + Math.max(0, sets - 1) * effectiveRest + 60; // +60s machine setup/transition
  }
  return Math.round(totalSec / 60);
}

export function computeDoubleProgression(lastSets, rule) {
  if (rule?.lockLoadIncrease) {
    return {
      action: 'scar_lock',
      nextKg: null,
      suggestion: `Fase 3 (proteção cicatriz): usa 50–60% da carga habitual, amplitude controlada (RIR ${rule.rir}) — sem subir carga esta semana.`
    };
  }
  if (!lastSets || !lastSets.length) {
    return { action: 'baseline', suggestion: `Escolhe carga para ${rule.rep_min}–${rule.rep_max} reps (RIR ${rule.rir})` };
  }

  // Evaluate only the most recent session date if dates are present
  const dated = lastSets.filter(s => s.date);
  let sessionSets = lastSets;
  if (dated.length) {
    const latestDate = dated.map(s => s.date).sort().slice(-1)[0];
    sessionSets = lastSets.filter(s => s.date === latestDate);
  }

  const working = sessionSets.filter(s => Number(s.reps) > 0);
  if (!working.length) return { action: 'baseline', suggestion: 'Sem séries válidas anteriores' };

  const targetKg = Math.max(...working.map(s => Number(s.kg) || 0));
  const allHitTop = working.length >= rule.sets && working.every(s => (Number(s.kg) || 0) >= targetKg && Number(s.reps) >= rule.rep_max);
  const allBelowMin = working.every(s => Number(s.reps) < rule.rep_min);

  if (allHitTop && targetKg > 0) {
    const inc = rule.incrementKg ?? (rule.isIsolation ? 1.25 : targetKg >= 60 ? 5 : 2.5);
    const next = Number((targetKg + inc).toFixed(2));
    return {
      action: 'increase',
      nextKg: next,
      suggestion: `Sobe para ${next} kg (todas as ${rule.sets} séries bateram ${rule.rep_max} reps a ${targetKg} kg!)`
    };
  }
  if (allBelowMin && targetKg > 5) {
    const dec = rule.incrementKg ?? (rule.isIsolation ? 1.25 : 2.5);
    const next = Math.max(0, Number((targetKg - dec).toFixed(2)));
    return {
      action: 'reduce',
      nextKg: next,
      suggestion: `Ajusta para ${next} kg para voltar confortavelmente a ${rule.rep_min}–${rule.rep_max} reps`
    };
  }
  return {
    action: 'hold_push_reps',
    nextKg: targetKg,
    suggestion: `Mantém ${targetKg} kg e tenta +1 rep em pelo menos 1 série (meta: ${rule.sets}×${rule.rep_max})`
  };
}

export const LEGACY_EXERCISE_ALIASES = {
  seated_cable_row: 'seated_cable_row_narrow',
  triceps_pushdown: 'unilateral_triceps_pushdown'
};

export function normalizeExerciseHistory(exerciseHistory) {
  const merged = {};
  for (const [rawId, sets] of Object.entries(exerciseHistory || {})) {
    const id = LEGACY_EXERCISE_ALIASES[rawId] || rawId;
    if (!merged[id]) merged[id] = [];
    merged[id].push(...(sets || []));
  }
  return merged;
}

export function analyzeExerciseEvolution(exerciseHistory, programData) {
  const results = [];
  const hist = normalizeExerciseHistory(exerciseHistory);

  for (const [exId, rawSets] of Object.entries(hist)) {
    const valid = (rawSets || []).filter(s => Number(s.reps) > 0 && Number(s.kg) >= 0);
    if (!valid.length) continue;

    // Group by date
    const byDate = {};
    for (const s of valid) {
      const d = s.date || 'sem-data';
      if (!byDate[d]) byDate[d] = [];
      byDate[d].push(s);
    }

    const sessions = Object.keys(byDate).sort().map(date => {
      const sets = byDate[date];
      let bestE1rm = 0;
      let topSet = sets[0];
      let tonnage = 0;
      for (const s of sets) {
        const e1 = computeEpleyE1rm(s.kg, s.reps);
        if (e1 >= bestE1rm) { bestE1rm = e1; topSet = s; }
        tonnage += (Number(s.kg) || 0) * (Number(s.reps) || 0);
      }
      return {
        date,
        setsCount: sets.length,
        bestE1rm,
        topKg: Number(topSet.kg) || 0,
        topReps: Number(topSet.reps) || 0,
        tonnage: Math.round(tonnage)
      };
    });

    const prE1rm = Math.max(...sessions.map(s => s.bestE1rm));
    const first = sessions[0];
    const latest = sessions[sessions.length - 1];
    const prev = sessions.length >= 2 ? sessions[sessions.length - 2] : null;
    const isPrToday = prev ? latest.bestE1rm > prev.bestE1rm && latest.bestE1rm >= prE1rm : latest.bestE1rm > 0;

    let deltaPct = 0;
    let totalGainPct = 0;
    let trend = 'baseline';
    let advice_pt = '1.ª sessão registada (base). Na próxima sessão, tenta +1 rep na 1.ª série ou igualar o topo das reps em todas as séries para subir a carga.';

    if (first && first.bestE1rm > 0 && sessions.length >= 2) {
      totalGainPct = Number((((latest.bestE1rm - first.bestE1rm) / first.bestE1rm) * 100).toFixed(1));
    }
    if (prev && prev.bestE1rm > 0) {
      deltaPct = Number((((latest.bestE1rm - prev.bestE1rm) / prev.bestE1rm) * 100).toFixed(1));
      if (deltaPct >= 1.5) {
        trend = 'improving';
        advice_pt = `A evoluir (+${deltaPct}% vs sessão anterior)! Continua com técnica limpa; quando todas as séries baterem o topo das reps, sobe +2,5 kg (ou +1,25 kg em isolamentos).`;
      } else if (deltaPct <= -3.0) {
        trend = 'fatigue';
        advice_pt = `Ligeira quebra (${deltaPct}%). Confirma sono (≥7 h) e proteína do dia; se repetir 2 treinos seguidos, faz 1 sessão leve de descarga (deload).`;
      } else {
        trend = 'stable';
        advice_pt = 'Estável — no próximo treino tenta +1 repetição na 1.ª série ou dá +15 s de descanso para desbloquear progressão.';
      }
    }

    const exDef = programData?.exercises?.[exId];
    results.push({
      id: exId,
      name_pt: exDef?.name_pt || exId,
      muscle: exDef?.muscle || 'Geral',
      anchor: !!exDef?.anchor,
      sessionsCount: sessions.length,
      prE1rm,
      latest,
      prev,
      isPrToday,
      deltaPct,
      totalGainPct,
      trend,
      advice_pt,
      sessions: sessions.slice(-8)
    });
  }

  return results.sort((a, b) => (b.anchor - a.anchor) || (b.latest.date.localeCompare(a.latest.date)));
}

export function computeWorkoutOverview(exerciseHistory, programData) {
  const hist = normalizeExerciseHistory(exerciseHistory);
  const byDate = {};
  let totalSets = 0;
  let totalTonnageKg = 0;
  let maxLoadKg = 0;

  for (const [exId, sets] of Object.entries(hist)) {
    for (const s of (sets || [])) {
      const kg = Number(s.kg) || 0;
      const reps = Number(s.reps) || 0;
      if (reps <= 0) continue;
      const d = s.date || 'sem-data';
      if (!byDate[d]) byDate[d] = { date: d, tonnage: 0, setsCount: 0, exercises: new Set() };
      const t = kg * reps;
      byDate[d].tonnage += t;
      byDate[d].setsCount += 1;
      byDate[d].exercises.add(exId);
      totalSets += 1;
      totalTonnageKg += t;
      if (kg > maxLoadKg) maxLoadKg = kg;
    }
  }

  const sessionsTimeline = Object.values(byDate)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-12)
    .map(s => ({
      date: s.date,
      tonnage: Math.round(s.tonnage),
      setsCount: s.setsCount,
      exercisesCount: s.exercises.size
    }));

  const evo = analyzeExerciseEvolution(hist, programData);
  const multi = evo.filter(e => e.sessionsCount >= 2);
  const avgStrengthGainPct = multi.length
    ? Number((multi.reduce((acc, e) => acc + e.totalGainPct, 0) / multi.length).toFixed(1))
    : 0;

  return {
    sessionsTimeline,
    totalLoggedDays: Object.keys(byDate).length,
    totalSets,
    totalTonnageKg: Math.round(totalTonnageKg),
    maxLoadKg: Number(maxLoadKg.toFixed(1)),
    avgStrengthGainPct,
    improvingCount: evo.filter(e => e.trend === 'improving').length,
    prsCount: evo.filter(e => e.isPrToday).length,
    exercises: evo
  };
}

export function getNextWorkoutSession(queueIndex, programData, opts = {}) {
  const {
    dateStr = '2026-12-02',
    scarOverride = null,
    tiredMode = false,
    block = 1,
    exerciseHistory = {} // { exId: [{ kg, reps, date }, ...] }
  } = opts;

  const phase = getScarPhase(dateStr, programData, scarOverride);
  const phaseInfo = programData.scar_phases[phase];
  const order = programData.queue_order;
  const sessionKey = order[((queueIndex % order.length) + order.length) % order.length];
  const phaseSessionDef = programData.phase_sessions?.[phase]?.[sessionKey];
  const sessionDef = phaseSessionDef || programData.sessions[sessionKey];

  if (phase === '1') {
    return {
      sessionKey,
      title: sessionDef.title,
      phase,
      phaseInfo,
      isRestDay: true,
      tiredMode,
      totalSets: 0,
      durationMin: 0,
      exercises: [],
      omitted: []
    };
  }

  const normHist = normalizeExerciseHistory(exerciseHistory);
  const rawList = tiredMode ? sessionDef.express : sessionDef.normal;
  const resolved = [];
  const omitted = Array.isArray(sessionDef.omitted) ? [...sessionDef.omitted] : [];
  const seenEx = new Set();

  for (const item of rawList) {
    const exId = item.ex;
    const exDef = programData.exercises[exId];
    if (!exDef || seenEx.has(exId)) continue;
    seenEx.add(exId);

    const useBlock2 = block >= 2 && exDef.block2_alt && phase === '4';
    const displayNamePt = useBlock2 ? exDef.block2_alt.name_pt : exDef.name_pt;
    const displayNameEn = useBlock2 ? exDef.block2_alt.name_en : exDef.name_en;
    const mediaId = useBlock2 ? exDef.block2_alt.media_id : exDef.media_id;

    const progRule = { ...item, isIsolation: !!exDef.isIsolation };
    const prog = computeDoubleProgression(normHist[exId], progRule);

    const hist = normHist[exId] || [];
    const bestE1rm = hist.length ? Math.max(...hist.map(s => computeEpleyE1rm(s.kg, s.reps))) : 0;

    resolved.push({
      id: exId,
      originalId: item.ex,
      role_pt: item.role_pt || null,
      name_pt: displayNamePt,
      name_en: displayNameEn,
      muscle: exDef.muscle,
      anchor: !!exDef.anchor,
      isIsolation: !!exDef.isIsolation,
      media_id: mediaId,
      images: [`assets/exercises/${mediaId}/0.jpg`, `assets/exercises/${mediaId}/1.jpg`],
      sets: item.sets,
      rep_min: item.rep_min,
      rep_max: item.rep_max,
      rir: item.rir,
      rest_s: item.rest_s,
      superset: item.superset || null,
      lockLoadIncrease: !!item.lockLoadIncrease,
      steps_pt: exDef.steps_pt,
      scarNote: item.scarNote || null,
      bestE1rm,
      progression: prog
    });
  }

  const totalSets = resolved.reduce((acc, e) => acc + (e.sets || 0), 0);
  const durationMin = computeSessionDurationMin(resolved, tiredMode);

  return {
    sessionKey,
    title: sessionDef.title,
    phase,
    phaseInfo,
    isRestDay: false,
    tiredMode,
    totalSets,
    durationMin,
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
