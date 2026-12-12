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
export function segmentWeightEpisodes(sortedWeights = [], gapResetDays = 30) {
  if (!sortedWeights.length) return [];
  const sorted = [...sortedWeights].sort((a, b) => (a.day ?? 0) - (b.day ?? 0));
  const episodes = [];
  let current = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const dt = (sorted[i].day ?? i) - (sorted[i - 1].day ?? (i - 1));
    if (dt > gapResetDays) {
      episodes.push(current);
      current = [sorted[i]];
    } else {
      current.push(sorted[i]);
    }
  }
  episodes.push(current);
  return episodes;
}

export function initialTargetsFromRenpho(readings, profile) {
  const { heightCm = 165, age = 31, sex = 'male', fallbackWeightKg = 69, pal = 1.50, deficitKcal = 350 } = profile;

  const valid = (readings || [])
    .filter(r => typeof r.kg === 'number' && r.kg > 35 && r.kg < 220)
    .map((r, idx) => {
      let day = typeof r.day === 'number' && Number.isFinite(r.day) ? r.day : null;
      if (day === null && r.date && /^\d{4}-\d{2}-\d{2}/.test(String(r.date))) {
        const [y, m, d] = String(r.date).slice(0, 10).split('-').map(Number);
        day = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
      }
      return { ...r, _sortDay: day !== null ? day : idx, _hasRealDay: day !== null };
    })
    .sort((a, b) => a._sortDay - b._sortDay);

  // Use 30-day recency window from latest weigh-in so multi-month old history (e.g. 2025 vs Dec 2026) never contaminates current baseline
  let recent = valid.slice(-14);
  if (valid.length && valid[valid.length - 1]._hasRealDay) {
    const latestDay = valid[valid.length - 1]._sortDay;
    const inWindow = valid.filter(r => r._hasRealDay && (latestDay - r._sortDay) <= 30);
    if (inWindow.length > 0) recent = inWindow.slice(-14);
  }

  let weightKg = fallbackWeightKg;
  let bfPct = null;
  let usedReadings = 0;

  if (recent.length > 0) {
    const rawMedW = median(recent.map(r => r.kg));
    const bfVals = recent.filter(r => typeof r.bfPct === 'number' && r.bfPct > 5 && r.bfPct < 55).map(r => r.bfPct);
    const rawMedBf = bfVals.length ? median(bfVals) : null;

    // Reject obvious outliers (>1.5 kg, >3.0 pp BF, or >2.5 pp water hydration spike from median)
    const waterVals = recent.filter(r => typeof r.waterPct === 'number' && r.waterPct > 35 && r.waterPct < 80).map(r => r.waterPct);
    const rawMedWater = waterVals.length >= 3 ? median(waterVals) : null;

    const clean = recent.filter(r => {
      if (Math.abs(r.kg - rawMedW) > 1.5) return false;
      if (rawMedBf !== null && typeof r.bfPct === 'number' && Math.abs(r.bfPct - rawMedBf) > 3.0) return false;
      if (rawMedWater !== null && typeof r.waterPct === 'number' && Math.abs(r.waterPct - rawMedWater) > 2.5) return false;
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
  let ffmKg = bfPct !== null && bfPct >= 10 && bfPct <= 35
    ? Number((weightKg * (1 - bfPct / 100)).toFixed(2))
    : Number((weightKg * 0.79).toFixed(2));
  let blendRule = '100% MSJ (sem histórico BIA suficiente nos últimos 30d)';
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

  // Anchor protein to FFM when clean BIA is validated (Helms 2014: 2.3-2.6 g/kg FFM), bounded to 1.95-2.20 g/kg BW
  const ffmAnchoredProt = (rmrKm !== null && usedReadings >= 5)
    ? Math.round(ffmKg * 2.50)
    : Math.round(weightKg * 2.03);
  const proteinG = Math.min(Math.round(weightKg * 2.20), Math.max(Math.round(weightKg * 1.95), ffmAnchoredProt));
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
 * 2. Continuous-Time Gap-Aware EWMA Trend Weight + Episode Reset (>30d hiatus)
 */
export function computeGapAwareEWMA(weights, tauDays = 9.5, maxJumpKg = 2.5, gapResetDays = 30) {
  if (!weights || !weights.length) return [];
  const sorted = [...weights].sort((a, b) => a.day - b.day);
  const out = [];
  let trend = sorted[0].kg;
  let prevDay = sorted[0].day;
  let episode = 0;

  for (let i = 0; i < sorted.length; i++) {
    const { day, kg } = sorted[i];
    if (i > 0) {
      const dt = Math.max(0.01, day - prevDay);
      if (dt > gapResetDays) {
        // Multi-month hiatus: start a fresh EWMA episode cleanly without rejecting post-hiatus weigh-in
        episode++;
        trend = kg;
        prevDay = day;
      } else {
        const next = sorted[i + 1];
        const allowedJump = maxJumpKg + 0.15 * Math.max(0, dt - 1);
        const isIsolatedSpike =
          dt <= 14 &&
          Math.abs(kg - trend) > allowedJump &&
          (!next || (next.day - day) > gapResetDays || Math.abs(next.kg - trend) <= allowedJump);
        if (isIsolatedSpike) continue;

        const alpha = 1 - Math.exp(-dt / tauDays);
        trend = alpha * kg + (1 - alpha) * trend;
        prevDay = day;
      }
    }
    out.push({ ...sorted[i], day, kg, episode, trend: Number(trend.toFixed(3)) });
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
    recompGuardActive: recompGuard && (idealTarget - state.targetKcal <= -deadbandKcal),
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
    limit = 250
  } = opts;

  const list = Array.isArray(recipesLib?.recipes) ? recipesLib.recipes : [];
  const pantrySet = new Set(pantryIds || []);
  const selectedArr = (selectedIds || []).filter(Boolean);
  const normTxt = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const q = normTxt(String(query || '').trim());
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
      const hay = normTxt(`${rec.title} ${rec.tagline} ${rec.style_tag || ''} ${(rec.ingredients_list_pt || []).join(' ')} ${(rec.optional_extras || []).map(e => e.label).join(' ')}`);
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
  const toFlavorBrief = (f) => ({
    id: f.id,
    name: f.name,
    profile: f.profile,
    kcal_per_serving: f.kcal_per_serving || 0,
    p: f.p || 0,
    c: f.c || 0,
    f: f.f || 0,
    ingredients_pt: f.ingredients_pt,
    prep_steps_pt: f.prep_steps_pt || [],
    add_after_reheat: !!f.add_after_reheat
  });
  const flavorList = flavor && !compatFlavors.some(f => f.id === flavor.id)
    ? [flavor, ...compatFlavors]
    : compatFlavors;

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
      flavor: flavor ? toFlavorBrief(flavor) : null,
      compatibleFlavors: flavorList.map(toFlavorBrief),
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
  const sd = programData?.scar_dates;
  if (!sd) return '4';
  const d = String(dateStr || '').slice(0, 10);
  if (sd.suture_removal_date && d <= sd.suture_removal_date) return '1';
  if (sd.phase3_start && d < sd.phase3_start) return '2';
  if (sd.phase4_start && d < sd.phase4_start) return '3';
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

function nextGymLoadUp(currentKg, rule) {
  const kg = Number(currentKg) || 0;
  const isIso = Boolean(rule?.isIsolation);
  if (typeof rule?.incrementKg === 'number' && rule.incrementKg > 0) {
    const step = isIso && kg < 15 ? 0.5 : 2.5;
    const snapped = roundTo(kg + rule.incrementKg, step);
    return Number((snapped > kg ? snapped : roundTo(kg, step) + step).toFixed(2));
  }
  if (!isIso) {
    const inc = kg >= 60 ? 5 : 2.5;
    let next = roundTo(kg + inc, 2.5);
    if (next <= kg) next = roundTo(kg, 2.5) + 2.5;
    return Number(next.toFixed(2));
  }
  // Isolations: >= 15 kg -> +2.5 kg (machines/cables/calves), < 15 kg -> +1/+2 kg (dumbbells), never .25/.75
  if (kg >= 15) {
    let next = roundTo(kg + 2.5, 2.5);
    if (next <= kg) next = roundTo(kg, 2.5) + 2.5;
    return Number(next.toFixed(2));
  }
  if (kg >= 10) {
    if (Math.abs(kg - 12.5) < 0.01) return 15;
    return Math.round(kg + 2);
  }
  const next = Math.round(kg + 1);
  return next > kg ? next : Math.ceil(kg) + 1;
}

function nextGymLoadDown(currentKg, rule) {
  const kg = Number(currentKg) || 0;
  const isIso = Boolean(rule?.isIsolation);
  if (rule?.bodyweight && kg <= 5) return 0;
  if (kg === 5) {
    const dec = typeof rule?.incrementKg === 'number' && rule.incrementKg > 0 ? rule.incrementKg : 2.5;
    return Math.max(0, Number(roundTo(kg - dec, 0.5).toFixed(2)));
  }
  if (typeof rule?.incrementKg === 'number' && rule.incrementKg > 0) {
    const step = isIso && kg < 15 ? 0.5 : 2.5;
    return Math.max(0, Number(roundTo(kg - rule.incrementKg, step).toFixed(2)));
  }
  if (!isIso) {
    const dec = kg > 60 ? 5 : 2.5;
    let next = roundTo(kg - dec, 2.5);
    if (next >= kg) next = Math.max(0, roundTo(kg, 2.5) - 2.5);
    return Math.max(0, Number(next.toFixed(2)));
  }
  if (kg >= 15) {
    let next = roundTo(kg - 2.5, 2.5);
    if (next >= kg) next = Math.max(0, roundTo(kg, 2.5) - 2.5);
    return Math.max(0, Number(next.toFixed(2)));
  }
  if (kg >= 10) {
    if (Math.abs(kg - 12.5) < 0.01) return 10;
    return Math.max(0, Math.round(kg - 2));
  }
  const next = Math.max(0, Math.round(kg - 1));
  return next < kg ? next : Math.max(0, Math.floor(kg) - 1);
}

export function computeDoubleProgression(
  lastSets,
  ruleOrRepMin,
  optionsOrRepMax = {},
  targetSetsArg,
  isIsolationArg,
  isBodyweightArg,
  legacyOptionsArg
) {
  let rule;
  let options;
  if (typeof ruleOrRepMin === 'number') {
    rule = {
      rep_min: ruleOrRepMin,
      rep_max: Number(optionsOrRepMax) || ruleOrRepMin,
      sets: Number(targetSetsArg) || 3,
      isIsolation: Boolean(isIsolationArg),
      bodyweight: Boolean(isBodyweightArg),
      rir: '1–2'
    };
    options = legacyOptionsArg || {};
  } else {
    rule = ruleOrRepMin || {};
    options = optionsOrRepMax || {};
  }

  const targetSets = Number(rule.sets) || 3;
  const repMin = Number(rule.rep_min) || 8;
  const repMax = Number(rule.rep_max) || 12;
  const rir = rule.rir ?? '1–2';
  const todayDateStr = options?.todayDateStr ? String(options.todayDateStr).slice(0, 10) : null;
  const isCompletedToday = Boolean(options?.isCompletedToday);
  const mode = todayDateStr
    ? (isCompletedToday ? 'completed_today' : 'in_progress_today')
    : 'legacy';

  const makePayload = (base, { todayText, nextText, legacyText }) => {
    if (mode === 'in_progress_today') {
      return { ...base, suggestion: todayText };
    }
    if (mode === 'completed_today') {
      const lowered = nextText.charAt(0).toLowerCase() + nextText.slice(1);
      return {
        ...base,
        nextSessionText: nextText,
        suggestion: `✓ Exercício concluído — ${lowered}`
      };
    }
    return { ...base, suggestion: legacyText };
  };

  if (rule?.lockLoadIncrease) {
    return makePayload(
      { action: 'scar_lock', nextKg: null },
      {
        todayText: `Fase 3 (proteção cicatriz): usa 50–60% da carga habitual, amplitude controlada (RIR ${rir}) — sem subir carga esta semana.`,
        nextText: `No próximo treino mantém 50–60% da carga habitual, amplitude controlada (RIR ${rir}) — sem subir carga nesta fase de proteção da cicatriz.`,
        legacyText: `Fase 3 (proteção cicatriz): usa 50–60% da carga habitual, amplitude controlada (RIR ${rir}) — sem subir carga esta semana.`
      }
    );
  }

  const workingAll = (lastSets || []).filter(s => !s.isWarmup && Number(s.reps) > 0);
  if (!workingAll.length) {
    return {
      action: 'baseline',
      nextKg: null,
      suggestion: mode === 'in_progress_today'
        ? (rule?.bodyweight
          ? `Hoje (1.ª sessão): começa em Peso Corporal (deixa vazio/0) ou indica o peso extra (ex: 10 kg) para ${repMin}–${repMax} reps (RIR ${rir}).`
          : `Hoje (1.ª sessão): encontra a tua carga de trabalho para ${repMin}–${repMax} reps controladas (RIR ${rir}).`)
        : (rule?.bodyweight
          ? `Começa em Peso Corporal (deixa vazio/0) ou indica o peso extra (ex: 10 kg) para ${repMin}–${repMax} reps (RIR ${rir}).`
          : `Escolhe a carga para ${repMin}–${repMax} reps controladas (RIR ${rir}).`)
    };
  }

  // Filter candidate history according to today's completion state:
  // - In-progress today: strictly anchor to prior sessions (< todayDateStr) so banner never flips mid-exercise
  // - Completed today: evaluate up to todayDateStr (including today's completed sets) for next session
  let candidateAll = workingAll;
  if (mode === 'in_progress_today') {
    candidateAll = workingAll.filter(s => {
      const d = String(s.date || '').slice(0, 10);
      return Boolean(d && d < todayDateStr);
    });
    if (!candidateAll.length) {
      return {
        action: 'baseline',
        nextKg: null,
        suggestion: rule?.bodyweight
          ? `1.ª sessão registada — encontra a tua carga de trabalho em Peso Corporal (ou +peso extra) para ${repMin}–${repMax} reps (RIR ${rir}).`
          : `1.ª sessão registada — encontra a tua carga de trabalho para ${repMin}–${repMax} reps (RIR ${rir}).`
      };
    }
  } else if (mode === 'completed_today') {
    const upToToday = workingAll.filter(s => {
      const d = String(s.date || '').slice(0, 10);
      return !d || d <= todayDateStr;
    });
    if (upToToday.length) candidateAll = upToToday;
  }

  // Evaluate only the most recent session date if dates are present
  const dated = candidateAll.filter(s => s.date);
  let sessionSets = candidateAll;
  if (dated.length) {
    const latestDate = dated.map(s => String(s.date).slice(0, 10)).sort().slice(-1)[0];
    sessionSets = candidateAll.filter(s => String(s.date || '').slice(0, 10) === latestDate);
  }

  const working = sessionSets
    .filter(s => !s.isWarmup && Number(s.reps) > 0)
    .map((s, idx) => ({ s, idx }))
    .sort((a, b) => {
      const an = Number(a.s.setNum);
      const bn = Number(b.s.setNum);
      if (Number.isInteger(an) && Number.isInteger(bn) && an !== bn) return an - bn;
      return a.idx - b.idx;
    })
    .map(x => x.s);

  if (!working.length) return { action: 'baseline', nextKg: null, suggestion: 'Sem séries válidas anteriores' };

  const loads = working.map(s => Number(s.kg) || 0);
  const repsArr = working.map(s => Number(s.reps) || 0);
  const maxKg = Math.max(...loads);
  const maxReps = Math.max(...repsArr);
  const firstKg = loads[0];
  const isPureBW = Boolean(rule?.bodyweight && maxKg === 0) || loads.every(k => k === 0);
  const fmtKg = (v) => (rule?.bodyweight ? `+${v} kg` : `${v} kg`);
  const allOvershotTop = working.length >= 2
    && working.every(s => Number(s.reps) >= repMax)
    && maxReps >= repMax + 2;

  // MODE A: Pure Bodyweight (0 kg extra across sets)
  let prevPlan = null;
  if (isPureBW) {
    const allHitTop = working.length >= targetSets && working.every(s => Number(s.reps) >= repMax);
    if (allHitTop) {
      prevPlan = makePayload(
        { action: 'add_load', nextKg: 5, isBodyweight: true },
        {
          todayText: `Hoje: adiciona +5 kg (disco/halter) na última série ou em todas (na última sessão bateste ${targetSets}×${repMax} em Peso Corporal!).`,
          nextText: `No próximo treino: adiciona +5 kg (disco/halter) na última série ou em todas (todas as ${targetSets} séries bateram ${repMax} reps em Peso Corporal!).`,
          legacyText: `Todas as ${targetSets} séries bateram ${repMax} reps em Peso Corporal! No próximo treino adiciona +5 kg (disco/halter) na última série ou em todas.`
        }
      );
    } else if (allOvershotTop) {
      prevPlan = makePayload(
        { action: 'add_load', nextKg: 5, isBodyweight: true },
        {
          todayText: `Hoje: Peso Corporal ficou leve (${maxReps} reps vs meta ${repMin}–${repMax}) — adiciona +5 kg (disco/halter)!`,
          nextText: `No próximo treino: Peso Corporal ficou leve (${maxReps} reps vs meta ${repMin}–${repMax}) — adiciona +5 kg (disco/halter)!`,
          legacyText: `Peso Corporal ficou leve (${maxReps} reps vs meta ${repMin}–${repMax}) — sobe carga adicionando +5 kg (disco/halter)!`
        }
      );
    } else {
      prevPlan = makePayload(
        { action: 'hold_bw', nextKg: 0, isBodyweight: true },
        {
          todayText: `Hoje (Peso Corporal): tenta +1 rep em pelo menos 1 série até completares ${targetSets}×${repMax} limpas.`,
          nextText: `No próximo treino: Peso Corporal — tenta +1 rep em pelo menos 1 série até completares ${targetSets}×${repMax} limpas.`,
          legacyText: `Peso Corporal: tenta +1 rep em pelo menos 1 série até completares ${targetSets}×${repMax} limpas.`
        }
      );
    }
  } else {
    // MODE B: Ascending Pyramid (user progressively increases load across sets, e.g. 80 -> 120 -> 160 or PC -> +10 kg)
    const isPyramid = working.length >= 2 && (
      (firstKg === 0 && maxKg > 0) ||
      (firstKg > 0 && ((maxKg - firstKg) / firstKg) >= 0.15)
    );
    if (isPyramid) {
      const topSets = working.filter(s => (Number(s.kg) || 0) >= maxKg * 0.95);
      const topHitMax = topSets.some(s => Number(s.reps) >= repMax);
      const nextTop = nextGymLoadUp(maxKg, rule);
      if (topHitMax) {
        prevPlan = makePayload(
          { action: 'increase_top_set', nextKg: nextTop, workingBaseKg: maxKg, rampDetected: true },
          {
            todayText: `Hoje (pirâmide): mantém a subida progressiva e tenta ${fmtKg(nextTop)} na série de topo (última sessão: ${repMax}+ reps a ${fmtKg(maxKg)})!`,
            nextText: `No próximo treino: mantém a subida progressiva e tenta ${fmtKg(nextTop)} na série de topo (bateste ${repMax} reps a ${fmtKg(maxKg)})!`,
            legacyText: `Pirâmide: bateste ${repMax} reps na série de topo (${fmtKg(maxKg)}) — no próximo treino mantém a subida progressiva e tenta ${fmtKg(nextTop)} na série de topo!`
          }
        );
      } else {
        prevPlan = makePayload(
          { action: 'hold_pyramid_top', nextKg: maxKg, workingBaseKg: maxKg, rampDetected: true },
          {
            todayText: `Hoje (pirâmide): mantém a subida progressiva até ${fmtKg(maxKg)} e tenta +1 rep na série de topo (meta: ${repMax} reps).`,
            nextText: `No próximo treino: mantém a subida progressiva até ${fmtKg(maxKg)} e tenta +1 rep na série de topo (meta: ${repMax} reps).`,
            legacyText: `Pirâmide: mantém a subida progressiva até ${fmtKg(maxKg)} e tenta +1 rep na série de topo (meta: ${repMax} reps).`
          }
        );
      }
    } else {
      // MODE C: Straight sets (same load across sets — Dynamic Double Progression)
      const targetKg = maxKg;
      const allHitTop = working.length >= targetSets && working.every(s => (Number(s.kg) || 0) >= targetKg && Number(s.reps) >= repMax);
      const allBelowMin = working.every(s => Number(s.reps) < repMin);

      if (allHitTop && targetKg > 0) {
        const next = nextGymLoadUp(targetKg, rule);
        prevPlan = makePayload(
          { action: 'increase', nextKg: next },
          {
            todayText: `Hoje: sobe para ${fmtKg(next)} (última sessão: todas as ${targetSets} séries bateram ${repMax} reps a ${fmtKg(targetKg)}!).`,
            nextText: `No próximo treino: sobe para ${fmtKg(next)} (todas as ${targetSets} séries bateram ${repMax} reps a ${fmtKg(targetKg)}!).`,
            legacyText: `Sobe para ${fmtKg(next)} (todas as ${targetSets} séries bateram ${repMax} reps a ${fmtKg(targetKg)}!)`
          }
        );
      } else if (allOvershotTop && targetKg > 0) {
        const next = nextGymLoadUp(targetKg, rule);
        prevPlan = makePayload(
          { action: 'increase', nextKg: next },
          {
            todayText: `Hoje: sobe para ${fmtKg(next)} (${fmtKg(targetKg)} ficou leve — chegaste às ${maxReps} reps numa meta de ${repMin}–${repMax}!).`,
            nextText: `No próximo treino: sobe para ${fmtKg(next)} (${fmtKg(targetKg)} ficou leve — chegaste às ${maxReps} reps numa meta de ${repMin}–${repMax}!).`,
            legacyText: `A carga ${fmtKg(targetKg)} ficou leve (${maxReps} reps vs meta ${repMin}–${repMax}) — sobe para ${fmtKg(next)}!`
          }
        );
      } else if (allBelowMin && (rule?.bodyweight ? targetKg > 0 : targetKg >= 5)) {
        const next = nextGymLoadDown(targetKg, rule);
        const isBackToBw = next === 0 && rule?.bodyweight;
        prevPlan = makePayload(
          { action: 'reduce', nextKg: next },
          {
            todayText: isBackToBw
              ? `Hoje: volta a Peso Corporal (0 kg extra) para voltares confortavelmente a ${repMin}–${repMax} reps.`
              : `Hoje: ajusta para ${fmtKg(next)} para voltares confortavelmente a ${repMin}–${repMax} reps.`,
            nextText: isBackToBw
              ? `No próximo treino: volta a Peso Corporal (0 kg extra) para voltares confortavelmente a ${repMin}–${repMax} reps.`
              : `No próximo treino: ajusta para ${fmtKg(next)} para voltares confortavelmente a ${repMin}–${repMax} reps.`,
            legacyText: isBackToBw
              ? `Volta a Peso Corporal (0 kg extra) para voltar confortavelmente a ${repMin}–${repMax} reps`
              : `Ajusta para ${fmtKg(next)} para voltar confortavelmente a ${repMin}–${repMax} reps`
          }
        );
      } else {
        prevPlan = makePayload(
          { action: 'hold_push_reps', nextKg: targetKg },
          {
            todayText: `Hoje: mantém ${fmtKg(targetKg)} e tenta +1 rep em pelo menos 1 série (meta: ${targetSets}×${repMax}).`,
            nextText: `No próximo treino: mantém ${fmtKg(targetKg)} e tenta +1 rep em pelo menos 1 série (meta: ${targetSets}×${repMax}).`,
            legacyText: `Mantém ${fmtKg(targetKg)} e tenta +1 rep em pelo menos 1 série (meta: ${targetSets}×${repMax}).`
          }
        );
      }
    }
  }

  // Load-shift guard in in_progress_today mode (e.g. unilateral <-> bilateral or machine swap):
  // Compare upward shift against max(prevTargetKg, prevMaxKg) * 1.25 and downward shift against
  // min(prevTargetKg, prevMinKg) * 0.70 so normal ascending pyramids (e.g. 120 kg on an 80/120/160 ramp) stay intact.
  if (mode === 'in_progress_today' && !rule?.bodyweight && !isPureBW && !prevPlan?.isBodyweight) {
    const todayWorking = workingAll.filter(
      s => String(s.date || '').slice(0, 10) === todayDateStr && (Number(s.kg) || 0) > 0
    );
    const prevTargetKg = Number(prevPlan?.nextKg) || 0;
    if (todayWorking.length > 0 && prevTargetKg > 0) {
      const todayMaxKg = Math.max(...todayWorking.map(s => Number(s.kg) || 0));
      const prevPositiveLoads = loads.filter(k => k > 0);
      const prevMinKg = prevPositiveLoads.length ? Math.min(...prevPositiveLoads) : prevTargetKg;
      const upperRefKg = Math.max(prevTargetKg, maxKg);
      const lowerRefKg = Math.min(prevTargetKg, prevMinKg);
      if (todayMaxKg > upperRefKg * 1.25 || todayMaxKg < lowerRefKg * 0.70) {
        return {
          action: 'new_baseline',
          nextKg: todayMaxKg,
          workingBaseKg: todayMaxKg,
          loadShiftDetected: true,
          prevTargetKg,
          suggestion: `Hoje (nova carga: ${todayMaxKg} kg): continua a ${todayMaxKg} kg nas séries restantes — carga diferente da sessão anterior (${prevTargetKg} kg).`
        };
      }
    }
  }

  return prevPlan;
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

function resolveExerciseDef(exId, programData) {
  if (!programData?.exercises) return null;
  if (programData.exercises[exId]) return programData.exercises[exId];
  if (exId.endsWith('__b2')) {
    const baseDef = programData.exercises[exId.slice(0, -4)];
    if (baseDef?.block2_alt) {
      const b2 = baseDef.block2_alt;
      return {
        ...baseDef,
        ...b2,
        bodyweight: typeof b2.bodyweight === 'boolean' ? b2.bodyweight : !!baseDef.bodyweight,
        isIsolation: typeof b2.isIsolation === 'boolean' ? b2.isIsolation : !!baseDef.isIsolation
      };
    }
  }
  const parentDef = Object.values(programData.exercises).find(
    (e) => e?.block2_alt && (e.block2_alt.id === exId || e.block2_alt.alt_id === exId)
  );
  if (parentDef?.block2_alt) {
    const b2 = parentDef.block2_alt;
    return {
      ...parentDef,
      ...b2,
      bodyweight: typeof b2.bodyweight === 'boolean' ? b2.bodyweight : !!parentDef.bodyweight,
      isIsolation: typeof b2.isIsolation === 'boolean' ? b2.isIsolation : !!parentDef.isIsolation
    };
  }
  return null;
}

export function analyzeExerciseEvolution(exerciseHistory, programData) {
  const results = [];
  const hist = normalizeExerciseHistory(exerciseHistory);

  for (const [exId, rawSets] of Object.entries(hist)) {
    // Always exclude warm-up sets from evolution, tonnage, and PRs
    const valid = (rawSets || []).filter(s => !s.isWarmup && Number(s.reps) > 0 && Number(s.kg) >= 0);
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
      let bestReps = 0;
      let totalReps = 0;
      let topSet = sets[0];
      let tonnage = 0;
      for (const s of sets) {
        const e1 = computeEpleyE1rm(s.kg, s.reps);
        const sKg = Number(s.kg) || 0;
        const sReps = Number(s.reps) || 0;
        const curTopKg = Number(topSet.kg) || 0;
        const curTopReps = Number(topSet.reps) || 0;
        if (e1 > bestE1rm || (e1 === bestE1rm && (sKg > curTopKg || (sKg === curTopKg && sReps >= curTopReps)))) {
          bestE1rm = e1;
          topSet = s;
        }
        if (sReps > bestReps) bestReps = sReps;
        totalReps += sReps;
        tonnage += sKg * sReps;
      }
      return {
        date,
        setsCount: sets.length,
        bestE1rm,
        bestReps,
        totalReps,
        topKg: Number(topSet.kg) || 0,
        topReps: Number(topSet.reps) || 0,
        tonnage: Math.round(tonnage)
      };
    });

    const prE1rm = Math.max(...sessions.map(s => s.bestE1rm));
    const prReps = Math.max(...sessions.map(s => s.bestReps));
    const first = sessions[0];
    const latest = sessions[sessions.length - 1];
    const prev = sessions.length >= 2 ? sessions[sessions.length - 2] : null;
    const priorSessions = sessions.slice(0, -1);
    const isPureBwHistory = sessions.every(s => s.bestE1rm === 0);

    let isPrToday = false;
    let deltaPct = 0;
    let totalGainPct = 0;
    let trend = 'baseline';
    let advice_pt = '1.ª sessão registada (base). Na próxima sessão, tenta +1 rep na 1.ª série ou igualar o topo das reps em todas as séries para subir a carga.';

    if (isPureBwHistory) {
      const priorMaxReps = priorSessions.length ? Math.max(...priorSessions.map(s => s.bestReps)) : 0;
      const priorMaxTotalReps = priorSessions.length ? Math.max(...priorSessions.map(s => s.totalReps)) : 0;
      isPrToday = prev
        ? (latest.bestReps > priorMaxReps || (latest.bestReps === priorMaxReps && latest.totalReps > priorMaxTotalReps))
        : (latest.bestReps > 0);

      if (first && first.bestReps > 0 && sessions.length >= 2) {
        totalGainPct = first.bestReps !== latest.bestReps
          ? Number((((latest.bestReps - first.bestReps) / first.bestReps) * 100).toFixed(1))
          : Number((((latest.totalReps - first.totalReps) / Math.max(1, first.totalReps)) * 100).toFixed(1));
      }
      if (prev && prev.bestReps > 0) {
        deltaPct = prev.bestReps !== latest.bestReps
          ? Number((((latest.bestReps - prev.bestReps) / prev.bestReps) * 100).toFixed(1))
          : Number((((latest.totalReps - prev.totalReps) / Math.max(1, prev.totalReps)) * 100).toFixed(1));
        if (deltaPct >= 1.5) {
          trend = 'improving';
          advice_pt = `Peso Corporal a evoluir (+${deltaPct}% vs sessão anterior — melhor série ${latest.bestReps} reps, ${latest.totalReps} reps totais)! Quando todas as séries baterem o topo das reps, adiciona +5 kg.`;
        } else if (deltaPct <= -3.0) {
          trend = 'fatigue';
          advice_pt = `Ligeira quebra em Peso Corporal (${deltaPct}% · ${latest.bestReps} reps / ${latest.totalReps} totais). Confirma sono (≥7 h) e proteína do dia; prioriza técnica limpa.`;
        } else {
          trend = 'stable';
          advice_pt = `Peso Corporal estável (${latest.bestReps} reps / ${latest.totalReps} totais) — no próximo treino tenta +1 repetição em pelo menos 1 série ou dá +15 s de descanso.`;
        }
      }
    } else {
      const priorMaxE1rm = priorSessions.length ? Math.max(...priorSessions.map(s => s.bestE1rm)) : 0;
      isPrToday = prev ? (latest.bestE1rm > priorMaxE1rm) : (latest.bestE1rm > 0);

      if (first && first.bestE1rm > 0 && sessions.length >= 2) {
        totalGainPct = Number((((latest.bestE1rm - first.bestE1rm) / first.bestE1rm) * 100).toFixed(1));
      }
      if (prev && prev.bestE1rm > 0) {
        deltaPct = Number((((latest.bestE1rm - prev.bestE1rm) / prev.bestE1rm) * 100).toFixed(1));
        if (deltaPct >= 1.5) {
          trend = 'improving';
          advice_pt = `A evoluir (+${deltaPct}% vs sessão anterior)! Continua com técnica limpa; quando todas as séries baterem o topo das reps, sobe +2,5 kg (ou +1–2 kg em halteres leves).`;
        } else if (deltaPct <= -3.0) {
          trend = 'fatigue';
          advice_pt = `Ligeira quebra (${deltaPct}%). Confirma sono (≥7 h) e proteína do dia; se repetir 2 treinos seguidos, faz 1 sessão leve de descarga (deload).`;
        } else {
          trend = 'stable';
          advice_pt = 'Estável — no próximo treino tenta +1 repetição na 1.ª série ou dá +15 s de descanso para desbloquear progressão.';
        }
      } else if (prev && prev.bestE1rm === 0 && latest.bestE1rm > 0) {
        trend = 'improving';
        advice_pt = `Passaste de Peso Corporal puro para carga externa (+${latest.topKg} kg)! Consolida técnica limpa e sobe reps até ao topo.`;
      }
    }

    const exDef = resolveExerciseDef(exId, programData);
    results.push({
      id: exId,
      name_pt: exDef?.name_pt || exId,
      muscle: exDef?.muscle || 'Geral',
      anchor: !!exDef?.anchor,
      bodyweight: !!exDef?.bodyweight || isPureBwHistory,
      sessionsCount: sessions.length,
      prE1rm,
      prReps,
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
      if (s.isWarmup) continue;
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
    exerciseHistory = {}, // { exId: [{ kg, reps, date, isWarmup? }, ...] }
    swapsToday = {} // { slotExId: swappedExId }
  } = opts;

  const phase = getScarPhase(dateStr, programData, scarOverride);
  const phaseNum = Number(phase) || 2;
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
  const rawList = (tiredMode ? sessionDef.express : sessionDef.normal) || [];
  const validItems = rawList.filter((item) => Boolean(programData.exercises?.[item.ex]));
  const omitted = Array.isArray(sessionDef.omitted) ? [...sessionDef.omitted] : [];
  const exercisesMap = programData.exercises || {};

  const resolveBlock2Info = (baseExId, baseDef) => {
    const b2 = baseDef?.block2_alt;
    if (!b2) return null;
    const matchedEntry = (!b2.id && !b2.alt_id && b2.media_id)
      ? Object.entries(exercisesMap).find(([oid, oex]) => oid !== baseExId && oex?.media_id === b2.media_id)
      : null;
    const rawId = b2.id || b2.alt_id || (matchedEntry ? matchedEntry[0] : `${baseExId}__b2`);
    const catalogDef = exercisesMap[rawId] || (matchedEntry ? matchedEntry[1] : null);
    return { b2, rawId, catalogDef };
  };

  // Pass 1: resolve every slot's active exercise safely without ever dropping a slot or colliding with another slot
  const baseSlotIds = validItems.map((item) => item.ex);
  const chosenIds = [...baseSlotIds];
  const slotPlans = [];

  for (let i = 0; i < validItems.length; i++) {
    const item = validItems[i];
    const slotId = item.ex;
    const origDef = exercisesMap[slotId];

    const otherIds = new Set();
    for (let j = 0; j < validItems.length; j++) {
      if (j === i) continue;
      otherIds.add(baseSlotIds[j]);
      otherIds.add(chosenIds[j]);
    }

    const b2InfoIfUnSwapped = (block >= 2 && phase === '4' && origDef.block2_alt)
      ? resolveBlock2Info(slotId, origDef)
      : null;

    // Combine original and Block 2 swap options for validating swapsToday[slotId]
    const combinedRawSwaps = [...(origDef.swap_options || [])];
    if (b2InfoIfUnSwapped) {
      const b2Swaps = Array.isArray(b2InfoIfUnSwapped.b2.swap_options)
        ? b2InfoIfUnSwapped.b2.swap_options
        : (b2InfoIfUnSwapped.catalogDef?.swap_options || []);
      for (const opt of b2Swaps) {
        if (!combinedRawSwaps.some((x) => x.ex === opt.ex)) combinedRawSwaps.push(opt);
      }
    }

    const validSwapTargets = combinedRawSwaps.filter(
      (o) => (o.min_phase || 2) <= phaseNum && exercisesMap[o.ex] && !otherIds.has(o.ex)
    );

    const wantedSwap = swapsToday && swapsToday[slotId];
    const isSwapValid = Boolean(wantedSwap && validSwapTargets.some((o) => o.ex === wantedSwap));
    const baseExId = isSwapValid ? wantedSwap : slotId;
    const baseExDef = exercisesMap[baseExId];

    const useBlock2 = !isSwapValid && Boolean(b2InfoIfUnSwapped);
    let effectiveId = baseExId;
    let b2Info = null;
    if (useBlock2) {
      b2Info = b2InfoIfUnSwapped;
      effectiveId = otherIds.has(b2Info.rawId) ? `${baseExId}__b2` : b2Info.rawId;
    }

    chosenIds[i] = effectiveId;
    slotPlans.push({
      item,
      slotId,
      origDef,
      isSwapValid,
      baseExId,
      baseExDef,
      useBlock2,
      b2Info,
      effectiveId
    });
  }

  // Pass 2: build resolved exercise payloads with collision-free swapOptions
  const resolved = [];
  for (let i = 0; i < slotPlans.length; i++) {
    const { item, slotId, origDef, isSwapValid, baseExDef, useBlock2, b2Info, effectiveId } = slotPlans[i];

    const otherSessionIds = new Set();
    for (let j = 0; j < slotPlans.length; j++) {
      if (j === i) continue;
      otherSessionIds.add(baseSlotIds[j]);
      otherSessionIds.add(chosenIds[j]);
    }

    const b2 = useBlock2 ? b2Info.b2 : null;
    const b2Cat = useBlock2 ? b2Info.catalogDef : null;

    const displayNamePt = useBlock2 ? (b2.name_pt || b2Cat?.name_pt || baseExDef.name_pt) : baseExDef.name_pt;
    const displayNameEn = useBlock2 ? (b2.name_en || b2Cat?.name_en || baseExDef.name_en) : baseExDef.name_en;
    const mediaId = useBlock2 ? (b2.media_id || b2Cat?.media_id || baseExDef.media_id) : baseExDef.media_id;
    const muscle = useBlock2 ? (b2.muscle || b2Cat?.muscle || baseExDef.muscle) : baseExDef.muscle;
    const isBW = useBlock2
      ? (typeof b2.bodyweight === 'boolean' ? b2.bodyweight : (b2Cat ? !!b2Cat.bodyweight : !!baseExDef.bodyweight))
      : !!baseExDef.bodyweight;
    const isIso = useBlock2
      ? (typeof b2.isIsolation === 'boolean' ? b2.isIsolation : (b2Cat ? !!b2Cat.isIsolation : !!baseExDef.isIsolation))
      : !!baseExDef.isIsolation;
    const stepsPt = useBlock2
      ? ((Array.isArray(b2.steps_pt) && b2.steps_pt.length) ? b2.steps_pt : ((Array.isArray(b2Cat?.steps_pt) && b2Cat.steps_pt.length) ? b2Cat.steps_pt : baseExDef.steps_pt))
      : baseExDef.steps_pt;

    const rawSwapSource = useBlock2
      ? (Array.isArray(b2.swap_options) ? b2.swap_options : (b2Cat?.swap_options || origDef.swap_options || []))
      : (origDef.swap_options || []);

    const allowedSwapList = rawSwapSource.filter((o) => {
      if ((o.min_phase || 2) > phaseNum) return false;
      if (!exercisesMap[o.ex]) return false;
      if (otherSessionIds.has(o.ex)) return false;
      // Avoid suggesting the currently active exercise as a swap when not swapped
      if (!isSwapValid && o.ex === effectiveId) return false;
      return true;
    });

    const progToday = String(opts.todayDateStr || dateStr || '').slice(0, 10) || null;
    const workingHist = (normHist[effectiveId] || []).filter(s => !s.isWarmup && Number(s.reps) > 0);
    const todayWorkingCount = progToday
      ? workingHist.filter(s => String(s.date || '').slice(0, 10) === progToday).length
      : 0;
    const progRule = { ...item, isIsolation: isIso, bodyweight: isBW };
    const prog = computeDoubleProgression(normHist[effectiveId], progRule, {
      todayDateStr: progToday,
      isCompletedToday: todayWorkingCount >= (Number(item.sets) || 1)
    });
    let bestE1rm = 0;
    let bestWorkingSet = null;
    for (const s of workingHist) {
      const kg = Number(s.kg) || 0;
      const reps = Number(s.reps) || 0;
      const e1 = computeEpleyE1rm(kg, reps);
      if (!bestWorkingSet) {
        bestE1rm = e1;
        bestWorkingSet = { kg, reps };
      } else if (e1 > bestE1rm || (e1 === bestE1rm && (kg > bestWorkingSet.kg || (kg === bestWorkingSet.kg && reps > bestWorkingSet.reps)))) {
        bestE1rm = e1;
        bestWorkingSet = { kg, reps };
      }
    }

    const swapOptions = allowedSwapList.map((o) => ({
      id: o.ex,
      name_pt: exercisesMap[o.ex].name_pt,
      muscle: exercisesMap[o.ex].muscle
    }));

    let rolePt = item.role_pt || null;
    if (useBlock2 && typeof b2?.role_pt === 'string' && b2.role_pt.trim()) {
      const b2Role = b2.role_pt.trim();
      const itemHasNumPrefix = typeof item.role_pt === 'string' && /^\d+\.\s/.test(item.role_pt.trim());
      const b2HasNumPrefix = /^\d+\.\s/.test(b2Role);
      rolePt = (itemHasNumPrefix && !b2HasNumPrefix) ? `${i + 1}. ${b2Role}` : b2Role;
    }

    resolved.push({
      id: effectiveId,
      slotId,
      originalId: slotId,
      originalNamePt: origDef.name_pt,
      isSwapped: isSwapValid,
      swapOptions,
      role_pt: rolePt,
      name_pt: displayNamePt,
      name_en: displayNameEn,
      muscle,
      anchor: !!baseExDef.anchor,
      isIsolation: isIso,
      bodyweight: isBW,
      media_id: mediaId,
      images: [`assets/exercises/${mediaId}/0.jpg`, `assets/exercises/${mediaId}/1.jpg`],
      sets: item.sets,
      rep_min: item.rep_min,
      rep_max: item.rep_max,
      rir: item.rir,
      rest_s: item.rest_s,
      superset: item.superset || null,
      lockLoadIncrease: !!item.lockLoadIncrease,
      steps_pt: stepsPt,
      scarNote: item.scarNote || null,
      bestE1rm,
      bestWorkingSet,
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

function splitCsvLine(line, delim) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function normalizeHeader(h) {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .replace(/^"|"$/g, '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function parseMetricNumber(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || s === '--' || s === '-' || /^n\/?a$/i.test(s)) return null;
  // Normalize EU decimal comma when no dot is present (e.g. "69,2 kg" -> "69.2")
  const cleaned = s.includes(',') && !s.includes('.')
    ? s.replace(',', '.')
    : s.replace(/,(?=\d{3}\b)/g, '');
  const m = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = parseFloat(m[0]);
  return Number.isFinite(n) ? n : null;
}

const MONTH_MAP = {
  jan: 1, janeiro: 1, january: 1,
  feb: 2, fev: 2, fevereiro: 2, february: 2,
  mar: 3, marco: 3, march: 3,
  apr: 4, abr: 4, abril: 4, april: 4,
  may: 5, mai: 5, maio: 5,
  jun: 6, junho: 6, june: 6,
  jul: 7, julho: 7, july: 7,
  aug: 8, ago: 8, agosto: 8, august: 8,
  sep: 9, sept: 9, set: 9, setembro: 9, september: 9,
  oct: 10, out: 10, outubro: 10, october: 10,
  nov: 11, novembro: 11, november: 11,
  dec: 12, dez: 12, dezembro: 12, december: 12
};

function parseTimeMinutes(str) {
  const m = String(str || '').match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!m) return null;
  let hh = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  const ampm = (m[4] || '').toLowerCase();
  if (ampm === 'pm' && hh < 12) hh += 12;
  if (ampm === 'am' && hh === 12) hh = 0;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function inferCsvDateOrder(lines, dateCol, delim, rawHeaders = [], timeCol = -1) {
  if (dateCol < 0) return 'DMY';
  let sawFirstGt12 = false;
  let sawSecondGt12 = false;
  let sawAmPm = false;
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delim);
    const cell = String(cols[dateCol] || '');
    const timeCell = timeCol >= 0 ? String(cols[timeCol] || '') : '';
    if (/\b(am|pm)\b/i.test(cell) || /\b(am|pm)\b/i.test(timeCell)) sawAmPm = true;
    const m = cell.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
    if (m) {
      const a = parseInt(m[1], 10);
      const b = parseInt(m[2], 10);
      if (a > 12) sawFirstGt12 = true;
      if (b > 12) sawSecondGt12 = true;
    }
  }
  if (sawSecondGt12 && !sawFirstGt12) return 'MDY';
  if (sawFirstGt12 && !sawSecondGt12) return 'DMY';
  const hdrJoined = rawHeaders.join(' ');
  const looksPortuguese = /[áàâãéêíóôõúç]/i.test(hdrJoined) || /\b(peso|gordura|medicao|hora da)\b/i.test(normalizeHeader(hdrJoined));
  if (sawAmPm && !looksPortuguese) return 'MDY';
  return 'DMY';
}

function parseRenphoDate(rawDate, rawTime = '', dateOrder = 'DMY') {
  const combined = `${String(rawDate || '').trim()} ${String(rawTime || '').trim()}`.trim();
  if (!combined) return null;
  const norm = combined.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const timeMin = parseTimeMinutes(norm);

  let y = null, mo = null, d = null;

  // 1) ISO / YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  let m = norm.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) {
    y = parseInt(m[1], 10);
    mo = parseInt(m[2], 10);
    d = parseInt(m[3], 10);
  }

  // 2) Numeric slash/dash/dot dates honoring file-level DMY vs MDY lock
  if (!y) {
    m = norm.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
    if (m) {
      const a = parseInt(m[1], 10);
      const b = parseInt(m[2], 10);
      y = parseInt(m[3], 10);
      if (y < 100) y += 2000;
      if (b > 12 && a <= 12) {
        mo = a; d = b;
      } else if (a > 12 && b <= 12) {
        d = a; mo = b;
      } else if (dateOrder === 'MDY') {
        mo = a; d = b;
      } else {
        d = a; mo = b;
      }
    }
  }

  // 3) Month name formats: "Dec 2, 2026" or "2 dez 2026" or "2 de dez. de 2026"
  if (!y) {
    const lower = norm.toLowerCase().replace(/\./g, ' ');
    const m1 = lower.match(/\b([a-z]{3,10})\s+(\d{1,2}),?\s+(\d{4})\b/);
    if (m1 && MONTH_MAP[m1[1]]) {
      mo = MONTH_MAP[m1[1]]; d = parseInt(m1[2], 10); y = parseInt(m1[3], 10);
    } else {
      const m2 = lower.match(/\b(\d{1,2})\s+(?:de\s+)?([a-z]{3,10})\s+(?:de\s+)?(\d{4})\b/);
      if (m2 && MONTH_MAP[m2[2]]) {
        d = parseInt(m2[1], 10); mo = MONTH_MAP[m2[2]]; y = parseInt(m2[3], 10);
      }
    }
  }

  // 4) Fallback Date.parse
  if (!y) {
    const ts = Date.parse(combined);
    if (Number.isFinite(ts)) {
      const dt = new Date(ts);
      y = dt.getUTCFullYear(); mo = dt.getUTCMonth() + 1; d = dt.getUTCDate();
    }
  }

  if (!y || !mo || !d || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const checkDt = new Date(Date.UTC(y, mo - 1, d));
  if (checkDt.getUTCFullYear() !== y || (checkDt.getUTCMonth() + 1) !== mo || checkDt.getUTCDate() !== d) {
    return null;
  }
  const isoDate = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const day = Math.floor(checkDt.getTime() / 86400000);
  const hhmm = timeMin !== null
    ? `${String(Math.floor(timeMin / 60)).padStart(2, '0')}:${String(timeMin % 60).padStart(2, '0')}`
    : null;
  return { date: isoDate, day, timeMin, measuredAt: hhmm ? `${isoDate} ${hhmm}` : isoDate };
}

function parseMassKg(rawCell, hdrLb, hdrSt) {
  if (rawCell === null || rawCell === undefined) return null;
  const s = String(rawCell).trim();
  if (!s || s === '--' || s === '-') return null;
  // Support UK stones & pounds: "10st 11.2lb" or "10:11.2 st"
  const stLb = s.match(/(\d+(?:[.,]\d+)?)\s*st(?:\s*[: ]?\s*(\d+(?:[.,]\d+)?)\s*(?:lb|lbs)?)?/i);
  if (stLb) {
    const st = parseFloat(stLb[1].replace(',', '.'));
    const lb = stLb[2] ? parseFloat(stLb[2].replace(',', '.')) : 0;
    if (Number.isFinite(st)) return Number((st * 6.35029318 + lb * 0.45359237).toFixed(2));
  }
  const val = parseMetricNumber(s);
  if (val === null) return null;
  if (hdrSt) return Number((val * 6.35029318).toFixed(2));
  const isLb = hdrLb || /\b(lb|lbs)\b/i.test(s);
  return Number((isLb ? val * 0.45359237 : val).toFixed(2));
}

/**
 * 9. Renpho Health CSV Parser (full 13+ metric EN/PT/MorphoScan RFC-4180 parser with file-level date order lock)
 */
export function parseRenphoCsv(csvText) {
  const cleanText = String(csvText || '').replace(/^\uFEFF/, '').trim();
  const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headerLine = lines[0];
  const commaCount = splitCsvLine(headerLine, ',').length;
  const semiCount = splitCsvLine(headerLine, ';').length;
  const delim = semiCount > commaCount ? ';' : ',';
  const rawHeaders = splitCsvLine(headerLine, delim);
  const headers = rawHeaders.map(normalizeHeader);

  const findCol = (patterns, exclude = []) => headers.findIndex((h) =>
    patterns.some((p) => h.includes(p)) && !exclude.some((ex) => h.includes(ex))
  );

  const dateCol = findCol(['time of measurement', 'hora da medicao', 'data da medicao', 'tempo de medicao', 'timestamp', 'date', 'data']);
  const timeCol = findCol(['time', 'hora'], ['time of measurement', 'hora da medicao', 'tempo de medicao', 'timestamp', 'date', 'data']);
  const weightCol = findCol(['weight', 'peso'], ['fat-free', 'fat free', 'sem gordura', 'ideal', 'alvo', 'target', 'lean', 'standard', 'padrao']);
  const bmiCol = findCol(['bmi', 'imc']);
  const bfCol = findCol(
    ['body fat', 'gordura corporal', 'bf%', 'fat rate', 'percentagem de gordura'],
    ['subcut', 'visceral', 'fat-free', 'fat free', 'sem gordura', 'mass', 'massa gorda', '(kg)', '(lb)', '(st)']
  );
  const ffmCol = findCol(['fat-free', 'fat free', 'sem gordura', 'lean body', 'massa magra']);
  const subcutCol = findCol(['subcutaneous', 'subcutan'], ['(kg)', '(lb)', 'mass']);
  const visceralCol = findCol(['visceral']);
  const waterCol = findCol(['body water', 'agua corporal', 'water', 'agua'], ['(kg)', '(lb)', 'mass']);
  const skelMuscleCol = findCol(['skeletal muscle', 'musculo esqueletic', 'musculatura esqueletic'], ['(kg)', '(lb)', 'mass', 'massa']);
  const muscleMassCol = findCol(['muscle mass', 'massa muscular', 'muscle(kg)', 'musculo(kg)', 'smm(kg)'], ['skeletal muscle(%', 'rate', '%']);
  const boneCol = findCol(['bone mass', 'massa ossea', 'bone', 'ossea'], ['%']);
  const proteinCol = findCol(['protein', 'proteina'], ['(kg)', '(lb)', 'mass']);
  const bmrCol = findCol(['bmr', 'tmb', 'basal', 'metabolismo basal']);
  const metAgeCol = findCol(['metabolic age', 'body age', 'idade metabolica', 'idade corporal']);
  const waistCol = findCol(['waist', 'cintura']);

  if (weightCol < 0) return [];
  const dateOrder = inferCsvDateOrder(lines, dateCol, delim, rawHeaders, timeCol);

  const isHdrLb = (idx) => idx >= 0 && /\b(lb|lbs)\b/i.test(rawHeaders[idx] || '');
  const isHdrSt = (idx) => idx >= 0 && /\b(st|stone)\b/i.test(rawHeaders[idx] || '');

  const parsedRows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delim);
    const kg = parseMassKg(cols[weightCol], isHdrLb(weightCol), isHdrSt(weightCol));
    if (kg === null || kg < 35 || kg > 220) continue;

    const dt = parseRenphoDate(dateCol >= 0 ? cols[dateCol] : '', timeCol >= 0 ? cols[timeCol] : '', dateOrder);
    if (!dt) continue;

    const bmi = bmiCol >= 0 ? parseMetricNumber(cols[bmiCol]) : null;
    const bfPct = bfCol >= 0 ? parseMetricNumber(cols[bfCol]) : null;
    const ffmRaw = ffmCol >= 0 ? parseMassKg(cols[ffmCol], isHdrLb(ffmCol), isHdrSt(ffmCol)) : null;
    const subcutFatPct = subcutCol >= 0 ? parseMetricNumber(cols[subcutCol]) : null;
    const visceralFat = visceralCol >= 0 ? parseMetricNumber(cols[visceralCol]) : null;
    const waterPct = waterCol >= 0 ? parseMetricNumber(cols[waterCol]) : null;
    const skeletalMusclePct = skelMuscleCol >= 0 ? parseMetricNumber(cols[skelMuscleCol]) : null;
    const muscleKg = muscleMassCol >= 0 ? parseMassKg(cols[muscleMassCol], isHdrLb(muscleMassCol), isHdrSt(muscleMassCol)) : null;
    const boneKg = boneCol >= 0 ? parseMassKg(cols[boneCol], isHdrLb(boneCol), isHdrSt(boneCol)) : null;
    const proteinPct = proteinCol >= 0 ? parseMetricNumber(cols[proteinCol]) : null;
    const bmrScale = bmrCol >= 0 ? parseMetricNumber(cols[bmrCol]) : null;
    const metabolicAge = metAgeCol >= 0 ? parseMetricNumber(cols[metAgeCol]) : null;
    const waistCm = waistCol >= 0 ? parseMetricNumber(cols[waistCol]) : null;

    const validBf = bfPct !== null && bfPct > 3 && bfPct < 60 ? Number(bfPct.toFixed(1)) : null;
    const ffmKg = ffmRaw !== null && ffmRaw > 25 && ffmRaw < kg
      ? ffmRaw
      : (validBf !== null ? Number((kg * (1 - validBf / 100)).toFixed(2)) : null);

    parsedRows.push({
      date: dt.date,
      day: dt.day,
      measuredAt: dt.measuredAt,
      timeMin: dt.timeMin,
      isFastedMorning: dt.timeMin !== null ? (dt.timeMin >= 240 && dt.timeMin <= 719) : null,
      kg,
      bmi: bmi !== null && bmi > 10 && bmi < 60 ? Number(bmi.toFixed(1)) : null,
      bfPct: validBf,
      ffmKg,
      subcutFatPct: subcutFatPct !== null && subcutFatPct > 2 && subcutFatPct < 60 ? Number(subcutFatPct.toFixed(1)) : null,
      visceralFat: visceralFat !== null && visceralFat >= 1 && visceralFat <= 60 ? Number(visceralFat.toFixed(1)) : null,
      waterPct: waterPct !== null && waterPct > 30 && waterPct < 85 ? Number(waterPct.toFixed(1)) : null,
      skeletalMusclePct: skeletalMusclePct !== null && skeletalMusclePct > 15 && skeletalMusclePct < 75 ? Number(skeletalMusclePct.toFixed(1)) : null,
      muscleKg: muscleKg !== null && muscleKg > 15 && muscleKg < kg ? muscleKg : null,
      boneKg: boneKg !== null && boneKg > 1 && boneKg < 8 ? Number(boneKg.toFixed(2)) : null,
      proteinPct: proteinPct !== null && proteinPct > 5 && proteinPct < 35 ? Number(proteinPct.toFixed(1)) : null,
      bmrScale: bmrScale !== null && bmrScale > 700 && bmrScale < 4500 ? Math.round(bmrScale) : null,
      metabolicAge: metabolicAge !== null && metabolicAge >= 12 && metabolicAge <= 99 ? Math.round(metabolicAge) : null,
      waistCm: waistCm !== null && waistCm > 45 && waistCm < 180 ? Number(waistCm.toFixed(1)) : null,
      source: 'renpho_csv'
    });
  }

  return mergeWeightHistory([], parsedRows).merged;
}

const BIA_FIELDS = [
  'bmi', 'bfPct', 'ffmKg', 'subcutFatPct', 'visceralFat', 'waterPct',
  'skeletalMusclePct', 'muscleKg', 'boneKg', 'proteinPct', 'bmrScale', 'metabolicAge'
];

function countBiaFields(row) {
  let c = 0;
  for (const f of BIA_FIELDS) {
    if (typeof row[f] === 'number' && Number.isFinite(row[f])) c++;
  }
  return c;
}

function isMorningWindow(timeMin) {
  return typeof timeMin === 'number' && Number.isFinite(timeMin) && timeMin >= 240 && timeMin <= 719;
}

function normalizeWeightRow(r) {
  if (!r || typeof r.kg !== 'number' || !Number.isFinite(r.kg) || r.kg < 35 || r.kg > 220) return null;
  let date = r.date ? String(r.date).slice(0, 10) : null;
  let day = typeof r.day === 'number' && Number.isFinite(r.day) ? Math.floor(r.day) : null;
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const [y, m, d] = date.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || (dt.getUTCMonth() + 1) !== m || dt.getUTCDate() !== d) return null;
    day = Math.floor(dt.getTime() / 86400000);
  } else if (day !== null) {
    date = new Date(day * 86400000).toISOString().slice(0, 10);
  } else {
    return null;
  }
  const ffmKg = (typeof r.ffmKg === 'number' && Number.isFinite(r.ffmKg))
    ? Number(r.ffmKg.toFixed(2))
    : (typeof r.bfPct === 'number' && Number.isFinite(r.bfPct) ? Number((r.kg * (1 - r.bfPct / 100)).toFixed(2)) : null);
  return {
    ...r,
    date,
    day,
    kg: Number(r.kg.toFixed(2)),
    ffmKg
  };
}

function arbitrateWeightRows(prev, inc) {
  const prevBia = countBiaFields(prev);
  const incBia = countBiaFields(inc);
  const prevMorn = isMorningWindow(prev.timeMin);
  const incMorn = isMorningWindow(inc.timeMin);

  let preferIncomingCore = false;
  if (inc.source === 'pwa') {
    preferIncomingCore = true;
  } else if (incBia > prevBia) {
    preferIncomingCore = true;
  } else if (incBia === prevBia) {
    if (incMorn && !prevMorn) preferIncomingCore = true;
    else if (incMorn === prevMorn && typeof inc.timeMin === 'number' && typeof prev.timeMin === 'number' && inc.timeMin < prev.timeMin) {
      preferIncomingCore = true;
    }
  }

  const base = preferIncomingCore ? { ...prev, ...inc } : { ...inc, ...prev };

  for (const key of [...BIA_FIELDS, 'waistCm', 'measuredAt', 'timeMin', 'isFastedMorning']) {
    const pVal = prev[key];
    const iVal = inc[key];
    if (preferIncomingCore) {
      base[key] = (iVal !== null && iVal !== undefined) ? iVal : (pVal !== null && pVal !== undefined ? pVal : null);
    } else {
      base[key] = (pVal !== null && pVal !== undefined) ? pVal : (iVal !== null && iVal !== undefined ? iVal : null);
    }
  }
  // Recalculate FFM if manual PWA weight changed while retaining BIA %BF
  if (inc.source === 'pwa' && typeof base.bfPct === 'number' && (inc.ffmKg === null || inc.ffmKg === undefined)) {
    base.ffmKg = Number((base.kg * (1 - base.bfPct / 100)).toFixed(2));
  } else if (base.ffmKg === null && typeof base.bfPct === 'number') {
    base.ffmKg = Number((base.kg * (1 - base.bfPct / 100)).toFixed(2));
  }
  return base;
}

/**
 * 10. Lossless Weight History Merger (never overwrites past dates, prefers fasted morning BIA 04:00-11:59, preserves manual waist)
 */
export function mergeWeightHistory(existing = [], incoming = []) {
  const byDate = new Map();
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const raw of existing || []) {
    const r = normalizeWeightRow(raw);
    if (!r) continue;
    const prev = byDate.get(r.date);
    byDate.set(r.date, prev ? arbitrateWeightRows(prev, r) : r);
  }

  for (const raw of incoming || []) {
    const inc = normalizeWeightRow(raw);
    if (!inc) continue;
    const prev = byDate.get(inc.date);
    if (!prev) {
      byDate.set(inc.date, inc);
      added++;
      continue;
    }

    const base = arbitrateWeightRows(prev, inc);
    const compareKeys = ['date', 'day', 'kg', 'waistCm', 'measuredAt', 'timeMin', ...BIA_FIELDS];
    const changed = compareKeys.some((k) => (prev[k] ?? null) !== (base[k] ?? null));
    if (changed) {
      byDate.set(inc.date, base);
      updated++;
    } else {
      skipped++;
    }
  }

  const merged = Array.from(byDate.values()).sort((a, b) => a.day - b.day);
  return { merged, added, updated, skipped };
}

/**
 * 11. Clinical Multi-Metric Body Composition Analyzer (RENPHO BIA + Active Episode Isolation + WHtR/RFM + BIA Confidence + LMRI)
 * Grounded in Siedler et al. (2023), Campa et al. (2021), Ashwell (2012), Woolcott & Bergman (2018),
 * Helms et al. (2014), Morton (2018), Garthe et al. (2011), Mountjoy et al. (IOC REDs 2023).
 */
export function analyzeBodyComposition(weights = [], profile = {}) {
  const { heightCm = 165, age = 31, sex = 'male', targetKcal = 1920, gapResetDays = 30 } = profile;
  const ewmaAll = computeGapAwareEWMA(weights, 9.5, 2.5, gapResetDays);
  if (!ewmaAll.length) return null;

  // Isolate the latest contiguous active episode so multi-month gaps (e.g. Oct 2025 -> Dec 2026) NEVER trigger false plateaus
  const latestEpisodeId = ewmaAll[ewmaAll.length - 1].episode ?? 0;
  const active = ewmaAll.filter((p) => (p.episode ?? 0) === latestEpisodeId);
  const latest = active[active.length - 1];
  const activeFirst = active[0];
  const allFirst = ewmaAll[0];

  const activeSpanDays = Math.max(0, latest.day - activeFirst.day);
  const totalSpanDays = Math.max(0, latest.day - allFirst.day);
  const heightM = heightCm / 100;

  // Unbiased weekly rate strictly inside active episode (last 21 days, min 6d span & 4 weigh-ins)
  const cutoff21 = latest.day - 21;
  const recent21 = active.filter((p) => p.day >= cutoff21);
  const ratePoints = recent21.length >= 4 && (recent21[recent21.length - 1].day - recent21[0].day) >= 6
    ? recent21.map((p) => ({ day: p.day, kg: p.kg }))
    : (active.length >= 4 && activeSpanDays >= 6 ? active.map((p) => ({ day: p.day, kg: p.kg })) : []);
  const slopeDay = ratePoints.length >= 4 ? olsSlopeKgPerDay(ratePoints) : null;
  const weeklyRateKg = slopeDay !== null ? Number((slopeDay * 7).toFixed(2)) : null;
  const weeklyRatePct = weeklyRateKg !== null ? Number(((weeklyRateKg / latest.trend) * 100).toFixed(2)) : null;

  const metricTrend = (field, series = active) => {
    const vals = series.filter((p) => typeof p[field] === 'number' && Number.isFinite(p[field]));
    if (!vals.length) return { latest: null, delta: null, baseline: null, count: 0 };
    const latestVal = vals[vals.length - 1][field];
    if (vals.length < 2) return { latest: latestVal, delta: null, baseline: latestVal, count: 1 };
    const split = Math.max(1, Math.floor(vals.length / 2));
    const earlyMed = median(vals.slice(0, Math.min(5, split)).map((p) => p[field]));
    const recentMed = median(vals.slice(-Math.min(5, vals.length - split)).map((p) => p[field]));
    return {
      latest: latestVal,
      recentMed: Number(recentMed.toFixed(2)),
      baseline: Number(earlyMed.toFixed(2)),
      delta: Number((recentMed - earlyMed).toFixed(2)),
      count: vals.length
    };
  };

  const bf = metricTrend('bfPct', active);
  const ffm = metricTrend('ffmKg', active);
  const muscle = metricTrend('muscleKg', active);
  const skel = metricTrend('skeletalMusclePct', active);
  const visceral = metricTrend('visceralFat', active);
  const subcut = metricTrend('subcutFatPct', active);
  const water = metricTrend('waterPct', active);
  const bone = metricTrend('boneKg', active);
  const protein = metricTrend('proteinPct', active);
  const waist = metricTrend('waistCm', active);

  const fatKgLatest = bf.latest !== null ? Number((latest.kg * (bf.latest / 100)).toFixed(2)) : null;
  const ffmLatest = ffm.latest !== null ? ffm.latest : (fatKgLatest !== null ? Number((latest.kg - fatKgLatest).toFixed(2)) : null);
  const bmiLatest = latest.bmi !== null && latest.bmi !== undefined
    ? latest.bmi
    : Number((latest.kg / (heightM * heightM)).toFixed(1));
  const ffmi = ffmLatest !== null ? Number((ffmLatest / (heightM * heightM)).toFixed(1)) : null;
  const nFfmi = ffmi !== null ? Number((ffmi + 6.1 * (1.80 - heightM)).toFixed(1)) : null;

  // WHtR (Ashwell 2012 / NICE NG246) & RFM (Woolcott & Bergman 2018)
  const whtr = waist.latest !== null ? Number((waist.latest / heightCm).toFixed(3)) : null;
  const rfmBfPct = waist.latest !== null
    ? Number(((sex === 'female' ? 76 : 64) - 20 * (heightCm / waist.latest)).toFixed(1))
    : null;
  const biaVsRfmGap = (bf.latest !== null && rfmBfPct !== null)
    ? Number((bf.latest - rfmBfPct).toFixed(1))
    : null;

  // Hydration-Adjusted BIA Confidence Score (0–100)
  const recent14Active = active.filter((p) => p.day >= latest.day - 14);
  const waterVals14 = recent14Active.filter((p) => typeof p.waterPct === 'number').map((p) => p.waterPct);
  const waterMed14 = waterVals14.length >= 3 ? median(waterVals14) : null;
  const waterShift = (water.latest !== null && waterMed14 !== null)
    ? Number((water.latest - waterMed14).toFixed(1))
    : null;

  const sTime = latest.timeMin === null || latest.timeMin === undefined
    ? 15
    : (isMorningWindow(latest.timeMin) ? 25 : 0);
  const sWaterShift = waterShift === null ? 15 : (Math.abs(waterShift) <= 0.8 ? 30 : Math.abs(waterShift) <= 1.5 ? 15 : 0);
  const sWaterAbs = water.latest === null ? 10 : (water.latest >= 50 && water.latest <= 65 ? 15 : 0);
  const ewmaDiff = Math.abs(latest.kg - latest.trend);
  const sEwma = ewmaDiff <= 0.7 ? 15 : (ewmaDiff <= 1.2 ? 8 : 0);
  const biaDays14 = recent14Active.filter((p) => typeof p.bfPct === 'number').length;
  const sDensity = biaDays14 >= 5 ? 15 : (biaDays14 >= 3 ? 8 : 0);
  const biaConfidence = sTime + sWaterShift + sWaterAbs + sEwma + sDensity;
  const biaConfidenceLabel = biaConfidence >= 75 ? 'Alta' : (biaConfidence >= 50 ? 'Moderada' : 'Baixa');

  const hydrationFlag =
    (water.latest !== null && water.latest < 50)
      ? { level: 'warn', text: `Água corporal baixa (${water.latest}% < 50%): possível desidratação — % gordura pode parecer artificialmente mais alta hoje.` }
      : (waterShift !== null && Math.abs(waterShift) >= 1.8)
        ? { level: 'info', text: `Oscilação hídrica (${waterShift > 0 ? '+' : ''}${waterShift} pp vs média 14d): variação de hoje reflete sobretudo água/glicogénio.` }
        : null;

  // Clinical status badges (ACE/ACSM + NICE WHtR)
  const bfZone = bf.latest === null ? null
    : sex === 'male'
      ? (bf.latest < 14 ? { label: 'Atlética', tone: 'good' } : bf.latest < 18 ? { label: 'Fitness', tone: 'good' } : bf.latest < 25 ? { label: 'Saudável', tone: 'neutral' } : { label: 'Acima do ideal', tone: 'warn' })
      : (bf.latest < 21 ? { label: 'Atlética', tone: 'good' } : bf.latest < 25 ? { label: 'Fitness', tone: 'good' } : bf.latest < 32 ? { label: 'Saudável', tone: 'neutral' } : { label: 'Acima do ideal', tone: 'warn' });

  const visceralZone = visceral.latest === null ? null
    : (visceral.latest <= 9 ? { label: 'Saudável (1–9)', tone: 'good' } : visceral.latest <= 14 ? { label: 'Atenção (10–14)', tone: 'warn' } : { label: 'Elevada (≥15)', tone: 'bad' });

  const waterZone = water.latest === null ? null
    : (water.latest < 50 ? { label: 'Baixa (<50%)', tone: 'warn' } : water.latest <= 65 ? { label: 'Ótima (50–65%)', tone: 'good' } : { label: 'Elevada (>65%)', tone: 'info' });

  const ffmiZone = nFfmi === null ? null
    : (nFfmi < 18 ? { label: 'Base', tone: 'neutral' } : nFfmi < 20 ? { label: 'Médio-Bom', tone: 'good' } : nFfmi < 22 ? { label: 'Atlético', tone: 'good' } : { label: 'Avançado', tone: 'good' });

  const whtrZone = whtr === null ? null
    : (whtr < 0.43 ? { label: 'Baixa (<0,43)', tone: 'info' } : whtr < 0.50 ? { label: 'Ótima (<0,50)', tone: 'good' } : whtr < 0.55 ? { label: 'Atenção (0,50–0,54)', tone: 'warn' } : { label: 'Elevada (≥0,55)', tone: 'bad' });

  // Lean Mass Retention Index (LMRI) — active only when >=28d contiguous & >=1.0 kg EWMA loss & moderate+ BIA confidence
  const activeWeightDelta = Number((latest.trend - activeFirst.trend).toFixed(2));
  let lmri = null;
  if (activeSpanDays >= 28 && activeWeightDelta <= -1.0 && ffm.delta !== null && biaConfidence >= 65) {
    const rawLmri = 1 - Math.max(0, -ffm.delta) / Math.abs(activeWeightDelta);
    lmri = Number(Math.max(0, Math.min(1.5, rawLmri)).toFixed(2));
  }

  // Evidence-based coaching diagnosis strictly on activeEpoch (never triggered across multi-month hiatus!)
  const eaFloorKcal = Math.max(1500, Math.round(30 * (ffmLatest || latest.kg * 0.79) + 143));
  let status = 'calibrating';
  let headline = 'A calibrar fase atual';
  let summary = `Fase ativa: ${active.length} ${active.length === 1 ? 'pesagem' : 'pesagens'} em ${activeSpanDays} ${activeSpanDays === 1 ? 'dia' : 'dias'}${ewmaAll.length > active.length ? ` (${ewmaAll.length} no arquivo total)` : ''}. Com 10–14 dias seguidos em jejum o motor ativa ajustes automáticos.`;
  let recommendedDeltaKcal = 0;
  let recompActive = false;
  const signals = [];

  if (hydrationFlag) signals.push(hydrationFlag.text);
  if (biaVsRfmGap !== null && Math.abs(biaVsRfmGap) > 4.0) {
    signals.push(`Diferença de ${Math.abs(biaVsRfmGap)} pp entre balança BIA (${bf.latest}%) e estimativa pela cintura RFM (${rfmBfPct}%): prioriza tendência de cintura e peso EWMA.`);
  }
  if (visceral.latest !== null && visceral.latest >= 10) {
    signals.push(`Gordura visceral em ${visceral.latest} (ideal ≤9): priorizar 8 000–10 000 passos/dia, sono ≥7h e fibra ≥25–30 g.`);
  }
  if (lmri !== null && lmri < 0.70) {
    signals.push(`Retenção de massa magra baixa (LMRI ${Math.round(lmri * 100)}%): reforçar proteína (≥135 g/dia) e considerar abrandar défice.`);
  }

  if (weeklyRateKg !== null && activeSpanDays >= 10 && active.length >= 5) {
    const bfDropping = biaConfidence >= 65 && bf.delta !== null && bf.delta <= -0.5;
    const ffmRising = biaConfidence >= 65 && ffm.delta !== null && ffm.delta >= 0.20;
    const ffmStableOrUp = (ffm.delta !== null && ffm.delta >= -0.1) || (muscle.delta !== null && muscle.delta >= -0.1);
    const waistDropping = waist.delta !== null && waist.delta <= -0.5;
    const compImproving = waistDropping || bfDropping || ffmRising;

    if (weeklyRatePct <= -1.05 || (weeklyRateKg <= -0.75 && ffm.delta !== null && ffm.delta <= -0.5 && biaConfidence >= 65)) {
      status = 'too_fast';
      headline = 'Perda demasiado rápida — proteger massa muscular';
      recommendedDeltaKcal = 100;
      summary = `Tendência a ${weeklyRateKg} kg/sem (${weeklyRatePct}%/sem). Acima de 1%/sem aumenta o risco de perda muscular — recomenda-se +100 kcal (hidratos) mantendo a proteína alta.`;
    } else if (weeklyRatePct <= -0.35 && weeklyRatePct >= -1.05) {
      status = 'optimal';
      headline = 'Zona ótima de perda de gordura';
      recommendedDeltaKcal = 0;
      summary = `Ritmo de ${weeklyRateKg} kg/sem (${Math.abs(weeklyRatePct)}%/sem)${ffmStableOrUp ? ' com boa preservação de massa magra' : ''}. Mantém a meta atual (${targetKcal} kcal).`;
    } else if (weeklyRateKg <= -0.10 && compImproving) {
      status = 'recomp';
      recompActive = true;
      headline = 'Perda moderada com recomposição ativa (não cortar calorias)';
      recommendedDeltaKcal = 0;
      summary = `Descida controlada (${weeklyRateKg} kg/sem · ${Math.abs(weeklyRatePct)}%/sem) enquanto a composição melhora${waistDropping ? ` (cintura ${waist.delta} cm)` : ''}${bfDropping ? ` (%MG ${bf.delta} pp)` : ''}${ffmRising ? ` (FFM +${ffm.delta} kg)` : ''}. Mantém as ${targetKcal} kcal atuais.`;
    } else if (weeklyRateKg <= -0.10) {
      status = 'steady_loss';
      headline = 'Perda ativa sustentada — manter meta';
      recommendedDeltaKcal = 0;
      summary = `Ritmo moderado e sustentável de ${weeklyRateKg} kg/sem (${Math.abs(weeklyRatePct)}%/sem)${ffmStableOrUp ? ' com massa magra preservada' : ''}. Sem razão para cortar calorias — mantém as ${targetKcal} kcal atuais.`;
    } else if (weeklyRateKg < 0.15 && compImproving) {
      status = 'recomp';
      recompActive = true;
      headline = 'Recomposição corporal ativa (não cortar calorias)';
      recommendedDeltaKcal = 0;
      summary = `Peso estável (${weeklyRateKg >= 0 ? '+' : ''}${weeklyRateKg} kg/sem) enquanto a composição melhora${waistDropping ? ` (cintura ${waist.delta} cm)` : ''}${bfDropping ? ` (%MG ${bf.delta} pp)` : ''}${ffmRising ? ` (FFM +${ffm.delta} kg)` : ''}. Mantém as ${targetKcal} kcal atuais.`;
    } else if (weeklyRateKg >= 0.15 && activeSpanDays >= 14 && !hydrationFlag) {
      status = 'gaining';
      const nextTarget = Math.max(eaFloorKcal, targetKcal - 100);
      recommendedDeltaKcal = nextTarget - targetKcal;
      headline = 'Tendência de subida de peso';
      summary = `Tendência em +${weeklyRateKg} kg/sem nos últimos ${Math.min(21, activeSpanDays)} dias. ${recommendedDeltaKcal < 0 ? `Recomenda-se ajustar ${recommendedDeltaKcal} kcal (→ ${nextTarget} kcal) ou subir passos diários.` : 'Já estás no piso de segurança energética — foca em consistência de passos e registo.'}`;
    } else if (activeSpanDays >= 21 && active.length >= 6 && !hydrationFlag && !waistDropping && !compImproving) {
      const nextTarget = Math.max(eaFloorKcal, targetKcal - 100);
      recommendedDeltaKcal = nextTarget - targetKcal;
      status = 'plateau';
      headline = 'Estagnação confirmada (≥21 dias)';
      summary = `Peso e composição estáveis há ${Math.min(28, activeSpanDays)} dias na fase atual sem redução de cintura. ${recommendedDeltaKcal < 0 ? `Ajuste seguro sugerido: ${recommendedDeltaKcal} kcal (→ ${nextTarget} kcal) sem descer abaixo do piso FFM (${eaFloorKcal} kcal).` : `Já estás no piso energético seguro (${eaFloorKcal} kcal) — aumenta +1 500 passos/dia em vez de cortar comida.`}`;
    } else {
      status = 'steady';
      recommendedDeltaKcal = 0;
      headline = 'Ritmo ligeiro e sustentável';
      summary = `Tendência em ${weeklyRateKg >= 0 ? '+' : ''}${weeklyRateKg} kg/sem na fase atual. Mantém consistência mais alguns dias antes de mexer nas calorias.`;
    }
  }

  return {
    count: ewmaAll.length,
    activeCount: active.length,
    spanDays: totalSpanDays,
    activeSpanDays,
    latest,
    weeklyRateKg,
    weeklyRatePct,
    bmiLatest,
    fatKgLatest,
    ffmLatest,
    ffmi,
    nFfmi,
    whtr,
    rfmBfPct,
    biaVsRfmGap,
    biaConfidence,
    biaConfidenceLabel,
    lmri,
    eaFloorKcal,
    metrics: { bf, ffm, muscle, skel, visceral, subcut, water, bone, protein, waist },
    zones: { bf: bfZone, visceral: visceralZone, water: waterZone, ffmi: ffmiZone, whtr: whtrZone },
    hydrationFlag,
    recompActive,
    status,
    headline,
    summary,
    recommendedDeltaKcal,
    signals
  };
}

function stableHashInt(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function isoWeekKeySimple(dateStr) {
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const wk = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
}

function calcSleepHoursFromTimes(bedtime, waketime) {
  if (!bedtime || !waketime) return null;
  const b = String(bedtime).split(':').map(Number);
  const w = String(waketime).split(':').map(Number);
  if (b.length < 2 || w.length < 2 || b.some(Number.isNaN) || w.some(Number.isNaN)) return null;
  let diff = (w[0] * 60 + w[1]) - (b[0] * 60 + b[1]);
  if (diff <= 0) diff += 1440;
  if (diff < 120 || diff > 960) return null;
  return Number((diff / 60).toFixed(1));
}

const COACH_QUEUE_LABELS = ['Upper A', 'Lower A', 'Upper B', 'Lower B'];

/**
 * 12. Elite Performance Coach Engine (14-Scenario Cross-Domain State Machine)
 * Grounded in Self-Determination Theory (Deci & Ryan / Teixeira 2012), Motivational Interviewing
 * (Miller & Rollnick), Feedback Intervention Theory (Kluger & DeNisi 1996), Implementation Intentions
 * (Gollwitzer), and Helms / Israetel / Nuckols / Norton evidence-based coaching principles.
 */
export function computeEliteCoach(state, macros, activeDate, program, opts = {}) {
  const st = state || {};
  const m = macros || { kcal: 0, p: 0, c: 0, f: 0 };
  const todayIso = opts.todayIso || activeDate;
  const isToday = activeDate === todayIso;
  const hour = typeof opts.hour === 'number' ? opts.hour : new Date().getHours();
  const [ay, am, ad] = String(activeDate).split('-').map(Number);
  const dow = Number.isFinite(ay) ? new Date(Date.UTC(ay, am - 1, ad)).getUTCDay() : 1; // 0=Sun..6=Sat
  const weekDaysLeft = dow === 0 ? 1 : (8 - dow);

  const targetKcal = Number(st.targetKcal) || 2000;
  const targetP = Number(st.proteinG) || 140;
  const lowProtFloor = Number(st.proteinLowFloorG) || 110;
  const remKcal = targetKcal - (m.kcal || 0);
  const overKcal = (m.kcal || 0) - targetKcal;
  const remP = Math.max(0, targetP - (m.p || 0));
  const protHit = (m.p || 0) >= (targetP - 5);
  const fatFloor = 45;
  const remFatFloor = Math.max(0, fatFloor - (m.f || 0));
  const fatFloorRisk = (remFatFloor >= 12 && (hour >= 17 || remKcal <= 450))
    || (protHit && remFatFloor > 5 && remKcal >= -150 && remKcal <= 200);

  const dayMeals = (st.mealsByDate && st.mealsByDate[activeDate]) || [];
  const creatineLogged = dayMeals.some((x) => x.refId === 'stp_creatina' || /creatina/i.test(String(x.title || '')));

  // Scale & Body Composition signals
  const weightsSorted = [...(st.weights || [])].filter((w) => w && w.date && typeof w.kg === 'number').sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const bc = weightsSorted.length ? analyzeBodyComposition(weightsSorted, { heightCm: 165, age: 31, sex: 'male', targetKcal }) : null;
  const todayWeight = weightsSorted.find((w) => w.date === activeDate) || null;
  const priorWeights = weightsSorted.filter((w) => w.date < activeDate);
  const prevWeight = priorWeights.length ? priorWeights[priorWeights.length - 1] : null;
  const deltaVsPrev = (todayWeight && prevWeight) ? Number((todayWeight.kg - prevWeight.kg).toFixed(2)) : null;
  const ewmaTrend = bc?.latest?.trend ?? null;
  const deltaVsEwma = (todayWeight && ewmaTrend !== null) ? Number((todayWeight.kg - ewmaTrend).toFixed(2)) : null;
  const recent14Weights = weightsSorted.slice(-14);
  const minRecentKg = recent14Weights.length ? Math.min(...recent14Weights.map((w) => w.kg)) : null;
  const isFreshLow14d = Boolean(todayWeight && prevWeight && todayWeight.kg <= minRecentKg && deltaVsPrev !== null && deltaVsPrev <= -0.25);
  const isScaleSpike = Boolean(todayWeight && ((deltaVsPrev !== null && deltaVsPrev >= 0.45) || (deltaVsEwma !== null && deltaVsEwma >= 0.45)));

  // Training & Scar signals
  const realQueueIdx = (((Number(st.queueIndex) || 0) % 4) + 4) % 4;
  const nextWorkoutLbl = COACH_QUEUE_LABELS[realQueueIdx];
  const normHist = normalizeExerciseHistory(st.exerciseHistory || {});
  const curWeek = isoWeekKeySimple(activeDate);
  const todayCutoff = String(todayIso || activeDate).slice(0, 10);
  const weekDoneSet = new Set((st.weeklyWorkoutLog || []).filter((w) => w.weekKey === curWeek).map((w) => w.sessionKey));
  let todaySetsCount = 0;
  let todayTonnageKg = 0;
  for (const sets of Object.values(normHist)) {
    for (const s of sets || []) {
      if (s.isWarmup || (Number(s.reps) || 0) <= 0) continue;
      const sDate = String(s.date || '').slice(0, 10);
      if (sDate === activeDate) {
        todaySetsCount++;
        todayTonnageKg += (Number(s.kg) || 0) * (Number(s.reps) || 0);
      }
      if (sDate && sDate < todayCutoff && s.sessionKey && isoWeekKeySimple(sDate) === curWeek) {
        weekDoneSet.add(s.sessionKey);
      }
    }
  }
  const orderKeys = program?.queue_order || ['UPPER_A', 'LOWER_A', 'UPPER_B', 'LOWER_B'];
  const curPhaseForFallback = getScarPhase(activeDate, program || null, st.scarOverride || null);
  for (const key of orderKeys) {
    if (weekDoneSet.has(key)) continue;
    const sessDef = program?.phase_sessions?.[curPhaseForFallback]?.[key] || program?.sessions?.[key];
    const rawItems = [
      ...(Array.isArray(sessDef?.normal) ? sessDef.normal : []),
      ...(Array.isArray(sessDef?.express) ? sessDef.express : [])
    ];
    const exList = Array.from(new Set(rawItems.map((it) => (typeof it === 'string' ? it : it?.ex)).filter(Boolean)));
    let matched = 0;
    for (const exId of exList) {
      if ((normHist[exId] || []).some((s) => {
        const sDate = String(s.date || '').slice(0, 10);
        return !s.isWarmup && (Number(s.reps) || 0) > 0 && sDate && sDate < todayCutoff && isoWeekKeySimple(sDate) === curWeek;
      })) matched++;
    }
    if (matched >= 2) weekDoneSet.add(key);
  }
  const weekDoneCount = weekDoneSet.size;
  const trainedToday = todaySetsCount > 0 || (st.weeklyWorkoutLog || []).some((w) => w.date === activeDate);
  const overview = program ? computeWorkoutOverview(normHist, program) : { exercises: [] };
  const todayPrs = (overview.exercises || []).filter((e) => e.isPrToday && e.latest?.date === activeDate);
  const nextSess = program ? getNextWorkoutSession(realQueueIdx, program, { dateStr: activeDate, todayDateStr: todayCutoff, scarOverride: st.scarOverride || null, tiredMode: st.tiredMode, block: st.trainingBlock || 1, exerciseHistory: normHist }) : null;
  const scarPhase = nextSess?.phase || getScarPhase(activeDate, program || null, st.scarOverride || null);
  const isClinicalRestDay = Boolean(nextSess?.isRestDay || scarPhase === '1');
  const canTrainToday = !isClinicalRestDay && !trainedToday && weekDoneCount < 4;
  const isUpperNext = String(nextSess?.sessionKey || orderKeys[realQueueIdx] || '').toUpperCase().startsWith('UPPER');
  const lastScarDiscomfort = Number(st.lastScarDiscomfort) || 0;

  // Recovery & Sleep/Steps signals
  const checkins = Array.isArray(st.checkins) ? st.checkins : [];
  const todayCheckin = [...checkins].reverse().find((c) => c.date === activeDate) || null;
  const sleepHours = todayCheckin ? calcSleepHoursFromTimes(todayCheckin.bedtime, todayCheckin.waketime) : null;
  const mood = todayCheckin?.mood ? Number(todayCheckin.mood) : null;
  const steps = todayCheckin?.steps ? Number(todayCheckin.steps) : (Number(st.todayAutoSteps) || null);
  const lowRecovery = Boolean((sleepHours !== null && sleepHours < 6.2) || (mood !== null && mood <= 2) || st.tiredMode);

  // Weekly nutrition average (for Sunday review & AI snapshot)
  let weekKcalSum = 0, weekProtSum = 0, weekFoodDays = 0;
  for (const [dStr, list] of Object.entries(st.mealsByDate || {})) {
    if (isoWeekKeySimple(dStr) === curWeek && Array.isArray(list) && list.length) {
      const dk = list.reduce((a, x) => a + (Number(x.kcal) || 0), 0);
      const dp = list.reduce((a, x) => a + (Number(x.p ?? x.proteinG) || 0), 0);
      if (dk >= 400) { weekKcalSum += dk; weekProtSum += dp; weekFoodDays++; }
    }
  }
  const avgWeekKcal = weekFoodDays ? Math.round(weekKcalSum / weekFoodDays) : null;
  const avgWeekProt = weekFoodDays ? Math.round(weekProtSum / weekFoodDays) : null;

  const snapshot = {
    date: activeDate,
    hour,
    kcal: m.kcal || 0,
    target_kcal: targetKcal,
    rem_kcal: remKcal,
    protein_g: m.p || 0,
    protein_target_g: targetP,
    carbs_g: m.c || 0,
    fat_g: m.f || 0,
    fat_floor_g: fatFloor,
    today_weight_kg: todayWeight?.kg ?? null,
    delta_vs_prev_kg: deltaVsPrev,
    ewma_trend_kg: ewmaTrend,
    water_pct: todayWeight?.waterPct ?? null,
    hydration_low: Boolean(todayWeight?.waterPct && todayWeight.waterPct < 50),
    weekly_rate_kg: bc?.weeklyRateKg ?? null,
    week_workouts_done: weekDoneCount,
    next_workout: isClinicalRestDay ? 'Descanso Clínico' : nextWorkoutLbl,
    trained_today: trainedToday,
    today_sets: todaySetsCount,
    today_tonnage_kg: Math.round(todayTonnageKg),
    today_pr_name: todayPrs[0]?.name_pt || null,
    scar_phase: scarPhase,
    scar_discomfort: lastScarDiscomfort,
    is_rest_day: isClinicalRestDay,
    sleep_hours: sleepHours,
    mood_1_5: mood,
    steps: steps,
    creatine_logged: creatineLogged
  };

  const pick = (scenarioId, variants) => {
    const idx = stableHashInt(`${activeDate}|${scenarioId}|${Math.floor((m.kcal || 0) / 300)}`) % variants.length;
    return { scenarioId, snapshot, ...variants[idx] };
  };

  // 1. Past-date review mode
  if (!isToday) {
    return {
      scenarioId: 'S00_PAST_DATE',
      tone: 'review',
      badge: `Registo · ${activeDate}`,
      observation: (m.kcal || 0) === 0
        ? `Sem refeições registadas em ${activeDate}.`
        : `Neste dia fechaste ${m.kcal}/${targetKcal} kcal (${m.p} g P · ${m.c} g HC · ${m.f} g G).`,
      priorityTitle: (m.kcal || 0) === 0
        ? 'Adiciona em baixo o que comeste nesse dia para manter o cálculo do TDEE real afiado.'
        : 'Podes ajustar ou completar qualquer refeição em falta diretamente na lista abaixo.',
      whyItMatters: 'Quanto mais completo o registo dos últimos 14–21 dias, mais exata fica a calibração automática das tuas calorias.',
      nextStepText: 'Quando terminares, volta ao dia de hoje.',
      cta: { id: 'btn-coach-today', label: '↩ Voltar a hoje', style: 'btn-outline' },
      snapshot
    };
  }

  // 2. Scar discomfort safety override
  if (lastScarDiscomfort > 0) {
    return {
      scenarioId: 'S11_SCAR_ALERT',
      tone: 'caution',
      badge: 'Segurança Cicatriz',
      observation: `Foi sinalizado desconforto (${lastScarDiscomfort}/10) na cicatriz do peito na última sessão.`,
      priorityTitle: 'Recua imediatamente carga e amplitude em qualquer exercício de peito/tração — regra absoluta: 0/10 repuxo.',
      whyItMatters: 'Forçar tensão cutânea antes da maturação dos tecidos atrasa semanas de recuperação sem ganho muscular real.',
      nextStepText: 'Se houver dor, vermelhidão ou repuxo persistente, confirma com o médico antes do próximo Upper.',
      cta: { id: 'btn-coach-treino', label: '🛡️ Rever fase da cicatriz', style: 'btn-outline' },
      snapshot
    };
  }

  // 3. Over-target day: adherence-neutral calm reset (zero guilt! Closes +151..+200 gap)
  if (overKcal > 150) {
    return pick('S12_OVER_TARGET', [
      {
        tone: 'recovery',
        badge: `Reset Calmo · +${overKcal} kcal`,
        observation: `Fechaste +${overKcal} kcal acima da meta hoje (${m.kcal}/${targetKcal} kcal · ${m.p} g de proteína).`,
        priorityTitle: `Fecha o registo com honestidade e volta exatamente às ${targetKcal} kcal amanhã — zero cortes de castigo.`,
        whyItMatters: `+${overKcal} kcal isoladas valem apenas ~${Math.round(overKcal / 7)} kcal/dia na média semanal; tentar compensar amanhã é o que dispara ciclos de descontrolo.`,
        nextStepText: `Toma a creatina${!creatineLogged ? ' (marca abaixo)' : ''} e aplica a regra de ouro: nunca falhar dois dias seguidos.`,
        cta: null
      },
      {
        tone: 'recovery',
        badge: `Reset Calmo · +${overKcal} kcal`,
        observation: `Dia mais alto em energia (+${overKcal} kcal) com ${m.p} g de proteína — o motor adaptativo absorve isto sem drama.`,
        priorityTitle: isClinicalRestDay
          ? 'Usa essa energia extra para acelerar a recuperação e cicatrização em vez de entrar em modo culpa.'
          : `Usa esse glicogénio extra para treinar forte em ${nextWorkoutLbl} em vez de entrar em modo culpa.`,
        whyItMatters: 'A aderência média ao longo de 30 dias decide os resultados infinitamente mais do que um dia perfeito.',
        nextStepText: 'Dorme bem hoje e retoma o batido matinal amanhã normalmente.',
        cta: null
      }
    ]);
  }

  // 4. Sunday weekly review (Sunday >= 17h — NEVER overrides critical protein/fat/post-workout/clinical-rest alerts)
  const hasCriticalSundayAlert = trainedToday || isClinicalRestDay || remP >= 35 || (fatFloorRisk && remP <= 25);
  if (dow === 0 && hour >= 17 && !hasCriticalSundayAlert) {
    return {
      scenarioId: 'S14_SUNDAY_REVIEW',
      tone: 'review',
      badge: 'Síntese da Semana',
      observation: `Fecho de semana: ${weekDoneCount}/4 treinos concluídos${avgWeekKcal ? ` · média de ${avgWeekKcal} kcal (${avgWeekProt} g P/dia)` : ''}${bc?.weeklyRateKg !== null && bc?.weeklyRateKg !== undefined ? ` · tendência ${bc.weeklyRateKg > 0 ? '+' : ''}${bc.weeklyRateKg} kg/sem` : ''}.`,
      priorityTitle: weekDoneCount >= 4
        ? 'Semana fechada a 4/4 — replica esta estrutura limpa na segunda-feira.'
        : 'Define já 4 janelas fixas na agenda da próxima semana para fechar os 4/4 sem atrito.',
      whyItMatters: 'Rever uma semana de cada vez permite corrigir a rota com dados frios em vez de impressões do dia.',
      nextStepText: 'Confirma a despensa/compras e faz a medição semanal de cintura em jejum se ainda não fizeste.',
      cta: { id: 'btn-coach-progresso', label: '📊 Abrir balanço em Progresso', style: 'btn-secondary' },
      snapshot
    };
  }

  // 5. Day cleanly closed
  if (protHit && remKcal >= -150 && remKcal <= 200 && remFatFloor <= 5) {
    return pick('S13_DAY_CLOSED', [
      {
        tone: 'positive',
        badge: 'Dia Fechado ✓',
        observation: `Execução limpa: ${m.kcal}/${targetKcal} kcal, ${m.p}/${targetP} g de proteína e ${m.f} g de gordura${trainedToday ? ' + treino concluído' : ''}${todayWeight ? ` (${todayWeight.kg} kg de manhã)` : ''}.`,
        priorityTitle: !creatineLogged ? 'Falta só os 5 g de creatina de hoje e fechar a cozinha.' : 'Cozinha fechada e creatina feita — agora o trabalho é dormir ≥7 h.',
        whyItMatters: 'São dias consistentemente limpos como este que constroem a recomposição corporal em 12 semanas.',
        nextStepText: !creatineLogged ? 'Marca a Creatina no plano abaixo e prepara o descanso.' : 'Desliga ecrãs cedo e deixa a recuperação consolidar o dia.',
        cta: todayCheckin ? null : { id: 'btn-coach-rotina', label: '🌙 Check-in rápido', style: 'btn-outline' }
      }
    ]);
  }

  // 6. CRITICAL FIX: Protein ALREADY hit, still >200 kcal left -> carbs & recovery, ZERO extra protein!
  if (protHit && remKcal > 200) {
    return pick('S01_PROT_HIT_CARBS_LEFT', [
      {
        tone: 'positive',
        badge: 'Hidratos & Recuperação',
        observation: `Proteína já está no saco (${m.p}/${targetP} g) e ainda tens ${remKcal} kcal livres${todayWeight ? `, com a balança hoje em ${todayWeight.kg} kg` : ''}.`,
        priorityTitle: `Usa estas ${remKcal} kcal em hidratos${remFatFloor > 5 ? ' e gordura boa' : ''} — zero necessidade de forçar mais proteína.`,
        whyItMatters: isClinicalRestDay
          ? 'Acima de ~2,0 g/kg a síntese proteica já está saturada; hidratos limpos apoiam a recuperação tecidular e o sono.'
          : `Acima de ~2,0 g/kg a síntese muscular já está saturada; hidratos agora enchem glicogénio para ${nextWorkoutLbl} e evitam fadiga.`,
        nextStepText: remFatFloor > 5
          ? `Garante primeiro +${remFatFloor} g de gordura boa (azeite, frutos secos ou chocolate negro) e fecha o resto com fruta, pão ou arroz.`
          : 'Fruta, arroz, batata, tosta ou aveia fecham a energia do dia de forma leve.',
        cta: canTrainToday
          ? { id: 'btn-coach-treino', label: `🏋️ Abrir ${nextWorkoutLbl}`, style: 'btn-secondary' }
          : (remKcal >= 300 ? { id: 'btn-coach-kitchen', label: '📖 Ideias na Cozinha', style: 'btn-secondary' } : null)
      },
      {
        tone: 'positive',
        badge: 'Hidratos & Recuperação',
        observation: `Alvo proteico cumprido (${m.p} g) com margem de ${remKcal} kcal${remFatFloor > 5 ? ` e +${remFatFloor} g até ao piso de gordura (45 g)` : ''}.`,
        priorityTitle: `Esquece o peito de frango extra: dirige estas ${remKcal} kcal para combustível muscular (hidratos${remFatFloor > 5 ? ' + gordura boa' : ''}).`,
        whyItMatters: 'Em défice, poupar hidratos quando a proteína já está fechada só rouba rendimento ao treino e qualidade ao sono.',
        nextStepText: `Encosta às ${targetKcal} kcal com hidratos limpos e garante a creatina à noite.`,
        cta: canTrainToday
          ? { id: 'btn-coach-treino', label: `🏋️ Abrir ${nextWorkoutLbl}`, style: 'btn-secondary' }
          : null
      }
    ]);
  }

  // 7. Hormonal fat floor risk late in the day (also catches protHit with remFatFloor 6..11 & remKcal <= 200)
  if (fatFloorRisk && remP <= 25) {
    return {
      scenarioId: 'S03_FAT_FLOOR',
      tone: 'caution',
      badge: 'Piso Hormonal · 45 g',
      observation: `Estás apenas com ${m.f} g de gordura hoje (piso mínimo: 45 g), com ${Math.max(0, remKcal)} kcal livres e ${m.p}/${targetP} g de proteína.`,
      priorityTitle: `Inclui +${remFatFloor} g de gordura boa antes de fechar o dia — 1 c. sopa de azeite (~10 g), ovos inteiros, salmão ou 20 g de frutos secos.`,
      whyItMatters: 'Descer repetidamente abaixo de 45 g de gordura penaliza testosterona, saciedade e recuperação articular.',
      nextStepText: 'Tempera o prato com azeite medido ou escolhe uma fonte com gordura saudável.',
      cta: { id: 'btn-coach-kitchen', label: '📖 Ver opções na Cozinha', style: 'btn-secondary' },
      snapshot
    };
  }

  // 8. Post-workout recognition
  if (trainedToday && hour >= 12) {
    return pick('S08_POST_WORKOUT', [
      {
        tone: 'positive',
        badge: todayPrs.length ? `PR Hoje · ${todayPrs.length}×` : 'Treino Concluído',
        observation: `Sessão de hoje registada${todaySetsCount ? ` (${todaySetsCount} séries · ${Math.round(todayTonnageKg).toLocaleString('pt-PT')} kg acumulados)` : ''}${todayPrs.length ? ` com novo PR em ${todayPrs[0].name_pt}` : ''} · ${weekDoneCount}/4 esta semana.`,
        priorityTitle: remP > 20
          ? `Fecha os ${remP} g de proteína em falta + hidratos (${Math.max(0, remKcal)} kcal livres) para consolidar o estímulo.`
          : `Proteína encaminhada — usa as ${Math.max(0, remKcal)} kcal livres em hidratos para repor glicogénio.`,
        whyItMatters: 'Manter ou subir força em défice é a prova mais fiável de que a massa magra está protegida.',
        nextStepText: 'Jantar sólido, 5 g de creatina à noite e foco em ≥7 h de sono.',
        cta: remP > 20 ? { id: 'btn-coach-kitchen', label: '📖 Escolher jantar pós-treino', style: 'btn-secondary' } : null
      }
    ]);
  }

  // 8b. Phase 1 clinical rest day (e.g. suture removal — NEVER tell user to train!)
  if (isClinicalRestDay) {
    return {
      scenarioId: 'S11_SCAR_REST_DAY',
      tone: 'recovery',
      badge: 'Fase 1 · Descanso Clínico',
      observation: `Hoje é dia de descanso clínico obrigatório da cicatriz (Fase 1 — sem treino de força). Nutrição em ${m.kcal}/${targetKcal} kcal e ${m.p}/${targetP} g de proteína.`,
      priorityTitle: remP >= 25
        ? `Zero ginásio hoje: foca na cicatrização e fecha os ${remP} g de proteína em falta (${Math.max(0, remKcal)} kcal livres).`
        : 'Zero ginásio hoje: mantém hidratação, caminhada leve se confortável e ≥7–8 h de sono para fechar a cicatrização.',
      whyItMatters: 'Respeitar o descanso obrigatório na remoção dos pontos evita deiscência e permite retomar o plano completo sem atrasos.',
      nextStepText: 'Mantém a proteína alta para síntese de colagénio e prepara a retoma gradual na Fase 2.',
      cta: remP >= 25
        ? { id: 'btn-coach-kitchen', label: '📖 Ver opções na Cozinha', style: 'btn-secondary' }
        : { id: 'btn-coach-rotina', label: '🌙 Registar sono & recuperação', style: 'btn-outline' },
      snapshot
    };
  }

  // 9. Pre-workout window (16:00–18:59)
  if (hour >= 16 && hour < 19 && canTrainToday) {
    const scarLine = (scarPhase === '2' && isUpperNext) ? ' Cicatriz Fase 2: controlo total e 0/10 repuxo.' : '';
    return {
      scenarioId: 'S07_PRE_WORKOUT',
      tone: 'focus',
      badge: `Pré-Treino · ${nextWorkoutLbl}`,
      observation: `Janela pré-treino com ${m.c || 0} g de hidratos e ${m.p || 0} g de proteína registados hoje (${weekDoneCount}/4 sessões esta semana).`,
      priorityTitle: (m.c || 0) < 90
        ? `Fecha o lanche com 30–40 g de hidratos antes de arrancares para ${nextWorkoutLbl}.${scarLine}`
        : `Combustível garantido (${m.c} g HC) — foco total na execução limpa de ${nextWorkoutLbl}.${scarLine}`,
      whyItMatters: 'Treinar com glicogénio disponível mantém a tensão mecânica alta em défice, que é o principal sinal para preservar músculo.',
      nextStepText: lowRecovery
        ? 'Com fadiga acumulada hoje, ativa o Modo Express (~32 min) em vez de faltar.'
        : `Revê as cargas da sessão anterior em ${nextWorkoutLbl} e ataca o topo das reps.`,
      cta: lowRecovery
        ? { id: 'btn-coach-express', label: `⚡ Abrir ${nextWorkoutLbl} (Express)`, style: 'btn-primary' }
        : { id: 'btn-coach-treino', label: `🏋️ Abrir ${nextWorkoutLbl}`, style: 'btn-primary' },
      snapshot
    };
  }

  // 10. Low recovery / fatigue guard
  if (lowRecovery && hour < 21) {
    return {
      scenarioId: 'S10_LOW_RECOVERY',
      tone: 'recovery',
      badge: 'Gestão de Fadiga',
      observation: `${sleepHours !== null && sleepHours < 6.2 ? `Sono curto (${sleepHours} h)` : 'Energia reportada em baixo'}${steps !== null ? ` · ${steps.toLocaleString('pt-PT')} passos` : ''} · proteína em ${m.p}/${targetP} g.`,
      priorityTitle: canTrainToday
        ? `Não faltes nem forces PR: usa o Modo Express (~32 min) em ${nextWorkoutLbl} mantendo técnica limpa.`
        : `Reduz atrito hoje: garante pelo menos ${lowProtFloor} g de proteína e aponta para ≥7,5 h de sono.`,
      whyItMatters: 'Sono curto eleva a fome (grelina) e reduz recuperação neuromuscular; gerir a fadiga hoje salva o resto da semana.',
      nextStepText: 'Zero cafeína depois das 15h e 15 min de caminhada leve para baixar o stress.',
      cta: canTrainToday
        ? { id: 'btn-coach-express', label: '⚡ Ativar Modo Express', style: 'btn-secondary' }
        : { id: 'btn-coach-rotina', label: '🌙 Atualizar Check-in', style: 'btn-outline' },
      snapshot
    };
  }

  // 11. Late afternoon / evening low protein
  if (hour >= 17 && remP >= 35) {
    return pick('S02_LATE_LOW_PROT', [
      {
        tone: 'focus',
        badge: 'Fechar Proteína',
        observation: `São ${hour}h e faltam ${remP} g de proteína dentro das ${Math.max(0, remKcal)} kcal livres${remFatFloor > 5 ? ` (+${remFatFloor} g até ao piso de 45 g de gordura)` : ''}.`,
        priorityTitle: `Constrói o jantar à volta da proteína principal (${remP > 55 ? '180–200 g cozinhados de carne/peixe + Skyr/ovos' : '150–170 g cozinhados de carne, peixe ou ovos'}).`,
        whyItMatters: 'Cumprir proteína em défice é a alavanca #1 que separa perder gordura de perder massa muscular.',
        nextStepText: 'Escolhe já o prato para evitar improvisar com fome mais tarde.',
        cta: { id: 'btn-coach-kitchen', label: '📖 Escolher jantar na Cozinha', style: 'btn-primary' }
      },
      {
        tone: 'focus',
        badge: 'Fechar Proteína',
        observation: `Levas ${m.p}/${targetP} g de proteína com ${Math.max(0, remKcal)} kcal livres para fechar o dia.`,
        priorityTitle: `Prioriza fontes proteicas limpas no jantar (frango, peru, pescada, atum ou Skyr) para fechar acima de ${lowProtFloor}–${targetP} g.`,
        whyItMatters: 'A retenção muscular durante o défice depende muito mais da consistência proteica diária do que de qualquer suplemento.',
        nextStepText: 'Se cozinhares 2 doses, já deixas o almoço de amanhã resolvido.',
        cta: { id: 'btn-coach-kitchen', label: '📖 Ver receitas proteicas', style: 'btn-primary' }
      }
    ]);
  }

  // 12. Sudden scale spike vs EWMA (disarm anxiety!)
  if (isScaleSpike && hour < 16) {
    return pick('S05_SCALE_SPIKE', [
      {
        tone: 'focus',
        badge: 'Ruído Hídrico · Calma',
        observation: `A balança subiu para ${todayWeight.kg} kg (+${Math.max(deltaVsPrev || 0, deltaVsEwma || 0).toFixed(2)} kg), mas a tua tendência real EWMA está em ${ewmaTrend?.toFixed(2)} kg${bc?.hydrationFlag ? ' com oscilação hídrica detetada' : ''}.`,
        priorityTitle: `Ignora o número isolado de hoje e cumpre exatamente as ${targetKcal} kcal — zero cortes reativos.`,
        whyItMatters: 'Ninguém ganha meio quilo de gordura numa noite (seriam +3 850 kcal de excedente). É água, sódio, glicogénio ou digestão.',
        nextStepText: 'Segue o plano normal hoje e deixa a média dos próximos 3–4 dias falar.',
        cta: { id: 'btn-coach-progresso', label: '📈 Ver curva EWMA', style: 'btn-outline' }
      }
    ]);
  }

  // 13. Fresh scale low (validate without euphoria or over-cutting! Guard hydration!)
  if (isFreshLow14d && hour < 16) {
    const hasWater = typeof todayWeight.waterPct === 'number' && Number.isFinite(todayWeight.waterPct);
    const waterStable = hasWater && todayWeight.waterPct >= 50 && !bc?.hydrationFlag;
    const waterLow = hasWater && todayWeight.waterPct < 50;
    const waterNote = waterStable
      ? `, água corporal estável (${todayWeight.waterPct}%)`
      : waterLow
        ? `, atenção: hidratação baixa (${todayWeight.waterPct}% < 50%) — parte desta descida pode ser perda hídrica`
        : (hasWater && bc?.hydrationFlag ? `, com oscilação hídrica (${todayWeight.waterPct}%)` : '');
    return pick('S04_FRESH_LOW', [
      {
        tone: waterLow ? 'caution' : 'positive',
        badge: waterLow ? `Mínimo · Hidratação Baixa (${todayWeight.waterPct}%)` : `Novo Mínimo · ${todayWeight.kg} kg`,
        observation: `Balança a ceder para ${todayWeight.kg} kg (${deltaVsPrev} kg vs anterior · tendência EWMA ${ewmaTrend?.toFixed(2)} kg)${waterNote}.`,
        priorityTitle: waterLow
          ? `Reforça a hidratação (+500–750 ml de água e eletrólitos) e mantém exatamente as ${targetKcal} kcal — não cortes comida por uma descida desidratada.`
          : `Não mexas nas calorias nem cortes mais comida — mantém exatamente as ${targetKcal} kcal e ${targetP} g de proteína.`,
        whyItMatters: waterLow
          ? 'Água corporal abaixo de 50% subestima o peso real na balança e inflaciona artificialmente a % de gordura na BIA.'
          : 'Uma descida limpa prova que o défice atual está a trabalhar; acelerar demasiado agora só aumenta fome e risco de perda muscular.',
        nextStepText: waterLow
          ? 'Hidrata bem ao longo do dia e confirma o peso amanhã em jejum.'
          : (canTrainToday
            ? `Mantém o ritmo fechando ${nextWorkoutLbl} (${weekDoneCount}/4 esta semana).`
            : 'Mantém a rotina normal de refeições e passos.'),
        cta: { id: 'btn-coach-progresso', label: '📊 Ver tendência em Progresso', style: 'btn-outline' }
      }
    ]);
  }

  // 14. Clean morning start (<12h)
  if (hour < 12 && (m.kcal || 0) < 500) {
    return {
      scenarioId: 'S06_MORNING_START',
      tone: 'focus',
      badge: todayWeight ? `Arranque · ${todayWeight.kg} kg` : 'Arranque do Dia',
      observation: `${todayWeight ? `Pesagem em jejum feita (${todayWeight.kg} kg)` : 'Ainda sem pesagem hoje'} · semana em ${weekDoneCount}/4 treinos (${nextWorkoutLbl} na fila${scarPhase === '2' && isUpperNext ? ', Fase 2 cicatriz' : ''}).`,
      priorityTitle: !todayWeight
        ? 'Se ainda estás em jejum, faz a pesagem RENPHO antes de comer; depois garante ~45 g de proteína no bloco matinal.'
        : 'Fecha o bloco matinal (batido + meio da manhã) para deixares ~45 g de proteína feitas antes do almoço.',
      whyItMatters: `Distribuir proteína desde cedo controla a fome à tarde e torna simples fechar os ${targetP} g sem esforço ao jantar.`,
      nextStepText: !todayWeight
        ? 'Importa o CSV em Progresso assim que te pesares.'
        : (canTrainToday ? `Define já a hora para fechar ${nextWorkoutLbl} hoje.` : 'Semana de treinos fechada — foco em passos e alimentação.'),
      cta: !todayWeight
        ? { id: 'btn-coach-renpho', label: '⚖️ Importar RENPHO', style: 'btn-outline' }
        : (canTrainToday ? { id: 'btn-coach-treino', label: `🏋️ Ver ${nextWorkoutLbl}`, style: 'btn-secondary' } : null),
      snapshot
    };
  }

  // 15. Midday smart momentum (0/4 vs 2/4 vs 4/4 weekly training cadence + macro trajectory)
  if (weekDoneCount >= 4) {
    return {
      scenarioId: 'S09_WEEK_COMPLETE',
      tone: 'positive',
      badge: 'Semana 4/4 Fechada',
      observation: `Treinos da semana cumpridos (4/4) · hoje vais em ${m.kcal}/${targetKcal} kcal e ${m.p}/${targetP} g de proteína${todayWeight ? ` (${todayWeight.kg} kg)` : ''}.`,
      priorityTitle: `Dia de recuperação ativa: fecha os ${remP} g de proteína em falta (${Math.max(0, remKcal)} kcal livres) e cumpre os passos.`,
      whyItMatters: 'O músculo consolida-se na recuperação entre sessões, não a acumular volume extra sem necessidade.',
      nextStepText: 'Mantém a alimentação limpa e uma boa noite de sono.',
      cta: todayCheckin ? null : { id: 'btn-coach-rotina', label: '🌙 Registar passos & sono', style: 'btn-outline' },
      snapshot
    };
  }

  if (weekDoneCount === 0 && (dow >= 3 || dow === 0)) {
    return {
      scenarioId: 'S09_ZERO_OF_FOUR',
      tone: 'focus',
      badge: 'Semana 0/4 · Arranque',
      observation: `Ainda vais em 0/4 treinos esta semana (restam ${weekDaysLeft} ${weekDaysLeft === 1 ? 'dia' : 'dias'}) · hoje levas ${m.kcal}/${targetKcal} kcal e ${m.p}/${targetP} g de proteína.`,
      priorityTitle: `Quebra a inércia hoje com ${nextWorkoutLbl} — se o tempo apertar, usa o Modo Express (~32 min).`,
      whyItMatters: 'Arrancar a primeira sessão da semana vale mais do que esperar pelo dia perfeito e perder ritmo.',
      nextStepText: `Mantém ~${Math.min(45, Math.max(25, Math.round(remP / 2)))} g de proteína por refeição principal e abre o treino.`,
      cta: { id: 'btn-coach-treino', label: `🏋️ Preparar ${nextWorkoutLbl}`, style: 'btn-primary' },
      snapshot
    };
  }

  return pick('S09_MIDDAY_MOMENTUM', [
    {
      tone: 'focus',
      badge: `Ritmo ${weekDoneCount}/4 · Em Dia`,
      observation: `Semana em ${weekDoneCount}/4 treinos (${nextWorkoutLbl} na fila${scarPhase === '2' && isUpperNext ? ' · Fase 2 cicatriz' : ''}) · hoje estás em ${m.kcal}/${targetKcal} kcal e ${m.p}/${targetP} g de proteína${todayWeight ? ` (${todayWeight.kg} kg)` : ''}.`,
      priorityTitle: remP > 20
        ? `Foco no próximo prato: ~${Math.min(48, Math.max(25, Math.round(remP / (remKcal > 800 ? 2 : 1))))} g de proteína dentro das ${Math.max(0, remKcal)} kcal livres.`
        : `Proteína controlada — mantém a distribuição de hidratos e passos até ao fim do dia.`,
      whyItMatters: 'Consistência em 4/4 sessões semanais com défice moderado entrega mais recomposição do que qualquer semana extrema.',
      nextStepText: canTrainToday ? `Deixa a mochila pronta para ${nextWorkoutLbl} hoje ou amanhã.` : 'Fecha o resto do dia dentro das macros.',
      cta: canTrainToday ? { id: 'btn-coach-treino', label: `🏋️ Ver ${nextWorkoutLbl}`, style: 'btn-secondary' } : null
    }
  ]);
}

/**
 * 13. Weekly Review Summary (Rolling 7d Nutrition + Current ISO Week Training + EWMA/Waist + Habits)
 */
export function computeWeeklyReview(state, programData, todayIso) {
  const st = state || {};
  const today = String(todayIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [ty, tm, td] = today.split('-').map(Number);
  const todayDayNum = Math.floor(Date.UTC(ty, tm - 1, td) / 86400000);
  const cutoffDayNum = todayDayNum - 6; // inclusive 7-day window
  const toDayNum = (iso) => {
    const parts = String(iso || '').slice(0, 10).split('-').map(Number);
    if (parts.length !== 3 || !Number.isFinite(parts[0])) return -1;
    return Math.floor(Date.UTC(parts[0], parts[1] - 1, parts[2]) / 86400000);
  };

  const targetKcal = Number(st.targetKcal) || 2000;
  const targetP = Number(st.proteinG) || 140;
  const lowProtFloor = Number(st.proteinLowFloorG) || 110;

  // 1. Rolling 7-day Nutrition
  let foodDays = 0, kcalSum = 0, pSum = 0, cSum = 0, fSum = 0, protFloorDays = 0;
  for (const [dStr, meals] of Object.entries(st.mealsByDate || {})) {
    const dn = toDayNum(dStr);
    if (dn < cutoffDayNum || dn > todayDayNum || !Array.isArray(meals) || !meals.length) continue;
    const dk = meals.reduce((a, x) => a + (Number(x.kcal) || 0), 0);
    const dp = meals.reduce((a, x) => a + (Number(x.p ?? x.proteinG) || 0), 0);
    const dc = meals.reduce((a, x) => a + (Number(x.c ?? x.carbsG) || 0), 0);
    const df = meals.reduce((a, x) => a + (Number(x.f ?? x.fatG) || 0), 0);
    if (dk >= 400) {
      foodDays++;
      kcalSum += dk;
      pSum += dp;
      cSum += dc;
      fSum += df;
      if (dp >= lowProtFloor) protFloorDays++;
    }
  }
  const avgKcal = foodDays ? Math.round(kcalSum / foodDays) : null;
  const avgProteinG = foodDays ? Math.round(pSum / foodDays) : null;
  const avgCarbsG = foodDays ? Math.round(cSum / foodDays) : null;
  const avgFatG = foodDays ? Math.round(fSum / foodDays) : null;

  // 2. Current ISO Week Training + Rolling 7-day PR Detection
  const curWeek = isoWeekKeySimple(today);
  const normHist = normalizeExerciseHistory(st.exerciseHistory || {});
  const weekDoneSet = new Set((st.weeklyWorkoutLog || []).filter((w) => w.weekKey === curWeek).map((w) => w.sessionKey));
  let weekSets = 0;
  let weekTonnageKg = 0;
  let weekPrsCount = 0;

  for (const sets of Object.values(normHist)) {
    const valid = (sets || []).filter((s) => !s.isWarmup && (Number(s.reps) || 0) > 0 && Number(s.kg) >= 0 && s.date);
    if (!valid.length) continue;

    const byDate = {};
    for (const s of valid) {
      const d = String(s.date).slice(0, 10);
      if (isoWeekKeySimple(d) === curWeek) {
        weekSets++;
        weekTonnageKg += (Number(s.kg) || 0) * (Number(s.reps) || 0);
        if (s.sessionKey && d < today) weekDoneSet.add(s.sessionKey);
      }
      if (!byDate[d]) byDate[d] = [];
      byDate[d].push(s);
    }

    // Detect if ANY session inside the rolling 7-day window beat this exercise's prior best
    const dates = Object.keys(byDate).sort();
    const isPureBw = valid.every((s) => (Number(s.kg) || 0) === 0);
    let runningBestE1rm = 0;
    let runningBestReps = 0;
    let runningBestTotalReps = 0;
    let hasPrior = false;
    let exHadPrInWindow = false;

    for (const d of dates) {
      const dn = toDayNum(d);
      const daySets = byDate[d];
      let bestE1rm = 0;
      let bestReps = 0;
      let totalReps = 0;
      for (const s of daySets) {
        const e1 = computeEpleyE1rm(s.kg, s.reps);
        const r = Number(s.reps) || 0;
        if (e1 > bestE1rm) bestE1rm = e1;
        if (r > bestReps) bestReps = r;
        totalReps += r;
      }

      if (hasPrior && dn >= cutoffDayNum && dn <= todayDayNum) {
        if (isPureBw) {
          if (bestReps > runningBestReps || (bestReps === runningBestReps && totalReps > runningBestTotalReps)) {
            exHadPrInWindow = true;
          }
        } else if (bestE1rm > runningBestE1rm) {
          exHadPrInWindow = true;
        }
      }

      if (bestE1rm > runningBestE1rm) runningBestE1rm = bestE1rm;
      if (bestReps > runningBestReps) runningBestReps = bestReps;
      if (totalReps > runningBestTotalReps) runningBestTotalReps = totalReps;
      hasPrior = true;
    }

    if (exHadPrInWindow) weekPrsCount++;
  }

  const weekWorkoutsDone = weekDoneSet.size;

  // 3. Body Composition & Waist
  const bc = (st.weights || []).length ? analyzeBodyComposition(st.weights, { heightCm: 165, age: 31, sex: 'male', targetKcal }) : null;

  // 4. Rolling 7-day Habits (Steps, Sleep, Water)
  const recentCheckins = (st.checkins || []).filter((c) => {
    const dn = toDayNum(c.date);
    return dn >= cutoffDayNum && dn <= todayDayNum;
  });
  const stepVals = recentCheckins.map((c) => Number(c.steps)).filter((n) => Number.isFinite(n) && n > 0);
  const sleepVals = recentCheckins.map((c) => calcSleepHoursFromTimes(c.bedtime, c.waketime)).filter((n) => n !== null);
  const waterVals = Object.entries(st.waterMlByDate || {})
    .filter(([dStr, ml]) => { const dn = toDayNum(dStr); return dn >= cutoffDayNum && dn <= todayDayNum && Number(ml) > 0; })
    .map(([, ml]) => Number(ml));

  const avgSteps = stepVals.length ? Math.round(stepVals.reduce((a, b) => a + b, 0) / stepVals.length) : null;
  const avgSleepHours = sleepVals.length ? Number((sleepVals.reduce((a, b) => a + b, 0) / sleepVals.length).toFixed(1)) : null;
  const avgWaterMl = waterVals.length ? Math.round(waterVals.reduce((a, b) => a + b, 0) / waterVals.length) : null;

  // 5. Verdict
  let verdictTone = 'focus';
  let verdictTitle = 'A recolher dados da semana';
  let verdictBody = 'Regista refeições e treinos ao longo de 4–7 dias para um balanço semanal completo.';

  if (foodDays >= 3 || weekWorkoutsDone >= 2) {
    const eaFloor = bc?.eaFloorKcal ?? Math.max(1500, Number(st.eaFloorKcal) || 1750);
    const protOk = avgProteinG === null || avgProteinG >= targetP - 15;
    const underEating = avgKcal !== null && avgKcal < targetKcal - 180;
    const severeUnderEating = avgKcal !== null && (avgKcal < eaFloor || avgKcal < targetKcal - 350);
    const overEating = avgKcal !== null && avgKcal > targetKcal + 180;
    const kcalOk = avgKcal === null || (!underEating && !overEating);
    const trainOk = weekWorkoutsDone >= 3;
    const remainingWorkouts = Math.max(0, 4 - weekWorkoutsDone);

    if (protOk && kcalOk && trainOk) {
      verdictTone = 'good';
      verdictTitle = 'Semana sólida — manter exatamente o plano';
      verdictBody = `Aderência forte (${weekWorkoutsDone}/4 treinos${avgProteinG ? ` · ${avgProteinG} g P/dia` : ''}${avgKcal ? ` · ${avgKcal} kcal/dia` : ''}). Zero necessidade de mexer nas calorias.`;
    } else if (severeUnderEating) {
      verdictTone = 'warn';
      verdictTitle = 'Alerta de sub-ingestão — proteger massa magra e energia';
      verdictBody = `Média de ${avgKcal} kcal/dia (${avgKcal - targetKcal} kcal vs alvo ${targetKcal} kcal${avgKcal < eaFloor ? ` e abaixo do piso de disponibilidade energética de ${eaFloor} kcal` : ''}). Défices excessivos aumentam fadiga e risco de perda muscular — reforça hidratos e refeições completas até perto das ${targetKcal} kcal${!protOk && avgProteinG !== null ? ` e sobe proteína (${avgProteinG}/${targetP} g)` : ''}.`;
    } else if (!protOk) {
      verdictTone = 'warn';
      verdictTitle = 'Prioridade da semana: subir consistência proteica';
      verdictBody = `Média proteica em ${avgProteinG} g/dia (alvo ${targetP} g). Garante o bloco matinal + 2 pratos principais com ≥35–45 g P para proteger a massa magra.`;
    } else if (underEating) {
      verdictTone = 'warn';
      verdictTitle = 'Média calórica abaixo do alvo — evitar sub-ingestão';
      verdictBody = `Média de ${avgKcal} kcal/dia (${avgKcal - targetKcal} kcal vs alvo ${targetKcal} kcal${avgProteinG ? ` · ${avgProteinG} g P` : ''}). Comer demasiado abaixo da meta prejudica recuperação e preservação muscular — fecha o défice com hidratos limpos.`;
    } else if (overEating) {
      verdictTone = 'warn';
      verdictTitle = 'Média calórica acima do alvo';
      verdictBody = `Média de ${avgKcal} kcal/dia (+${avgKcal - targetKcal} kcal vs ${targetKcal} kcal). Sem cortes radicais: volta ao plano base amanhã e mantém ≥8 000 passos.`;
    } else if (remainingWorkouts > 0) {
      verdictTone = 'focus';
      verdictTitle = `Bom caminho — foco em fechar ${remainingWorkouts} treino${remainingWorkouts === 1 ? '' : 's'}`;
      verdictBody = `Nutrição controlada${avgKcal ? ` (${avgKcal} kcal · ${avgProteinG} g P)` : ''}. Fechar os 4/4 treinos desta semana consolida força e recomposição.`;
    } else {
      verdictTone = 'good';
      verdictTitle = 'Treinos 4/4 concluídos — manter consistência';
      verdictBody = `Os 4/4 treinos da semana estão fechados${avgKcal ? ` (${avgKcal} kcal · ${avgProteinG} g P)` : ''}. Prioriza recuperação, sono e passos diários.`;
    }
  }

  return {
    weekKey: curWeek,
    foodDays,
    avgKcal,
    avgProteinG,
    avgCarbsG,
    avgFatG,
    protFloorDays,
    targetKcal,
    targetP,
    weekWorkoutsDone,
    weekSets,
    weekTonnageKg: Math.round(weekTonnageKg),
    weekPrsCount,
    weeklyRateKg: bc?.weeklyRateKg ?? null,
    latestEwmaKg: bc?.latest?.trend ?? null,
    latestWaistCm: bc?.metrics?.waist?.latest ?? null,
    waistDeltaCm: bc?.metrics?.waist?.delta ?? null,
    avgSteps,
    avgSleepHours,
    avgWaterMl,
    verdictTone,
    verdictTitle,
    verdictBody
  };
}




