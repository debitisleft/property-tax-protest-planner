/*
 * Texas Property Tax Protest Planner — planning engine
 * No dependencies. Works in the browser and Node.
 * Planning aid only; not legal or tax advice.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ProtestPlanner = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var EVIDENCE = [
    { id: 'notice', label: 'Notice of appraised value', weight: 3, help: 'The current notice from the appraisal district.' },
    { id: 'comps', label: 'Three or more comparable sales', weight: 3, help: 'Recent sales of similar property in your area.' },
    { id: 'photos', label: 'Photos of condition or deferred maintenance', weight: 2, help: 'Show what the district may have missed.' },
    { id: 'repairs', label: 'Repair estimates or contractor bids', weight: 2, help: 'Document costs the value should reflect.' },
    { id: 'closing', label: 'Closing statement or recent purchase price', weight: 2, help: 'Especially useful if you bought recently.' },
    { id: 'income', label: 'Income and expense statement', weight: 1, help: 'For income-producing or commercial property.' },
    { id: 'equity', label: 'Equity or sales-comparison analysis', weight: 2, help: 'Shows your property is assessed above peers.' },
    { id: 'exemptions', label: 'Exemption or special-appraisal review', weight: 2, help: 'Homestead, agriculture, or other qualification issues.' }
  ];

  function parseDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new Error('Date must be YYYY-MM-DD.');
    }
    var parts = value.split('-').map(Number);
    var d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    if (d.getUTCFullYear() !== parts[0] || d.getUTCMonth() !== parts[1] - 1 || d.getUTCDate() !== parts[2]) {
      throw new Error('Invalid date: ' + value);
    }
    return d;
  }

  function iso(d) {
    return d.toISOString().slice(0, 10);
  }

  function addDays(d, n) {
    var x = new Date(d.getTime());
    x.setUTCDate(x.getUTCDate() + n);
    return x;
  }

  // Texas: May 15 or 30 days after the notice is mailed, whichever is later.
  function protestDeadline(noticeDate) {
    var notice = parseDate(noticeDate);
    var year = notice.getUTCFullYear();
    var may15 = new Date(Date.UTC(year, 4, 15));
    var plus30 = addDays(notice, 30);
    return iso(plus30.getTime() > may15.getTime() ? plus30 : may15);
  }

  function daysBetween(fromISO, toISO) {
    return Math.round((parseDate(toISO).getTime() - parseDate(fromISO).getTime()) / 86400000);
  }

  function median(values) {
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function money(n) {
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function validComps(comps) {
    if (!Array.isArray(comps)) return [];
    return comps.map(function (c) {
      return { price: Number(c && c.price), sqft: Number(c && c.sqft) };
    }).filter(function (c) {
      return isFinite(c.price) && c.price > 0;
    }).slice(0, 5);
  }

  function evidenceSummary(selected) {
    var chosen = {};
    (selected || []).forEach(function (id) { chosen[id] = true; });
    var total = 0;
    var earned = 0;
    var missing = [];
    EVIDENCE.forEach(function (item) {
      total += item.weight;
      if (chosen[item.id]) {
        earned += item.weight;
      } else {
        missing.push(item);
      }
    });
    var score = total ? Math.round((earned / total) * 100) : 0;
    var tier = score >= 75 ? 'Ready' : score >= 50 ? 'Nearly ready' : 'Thin';
    return { score: score, tier: tier, missing: missing, selected: Object.keys(chosen) };
  }

  function assess(input, todayISO) {
    if (!input || typeof input !== 'object') throw new Error('Input is required.');
    var noticeDate = input.noticeDate;
    var deadline = protestDeadline(noticeDate);
    var today = todayISO || new Date().toISOString().slice(0, 10);
    var daysLeft = daysBetween(today, deadline);

    var assessed = Number(input.assessedValue);
    if (!isFinite(assessed) || assessed <= 0) throw new Error('Assessed value must be greater than zero.');
    var proposed = Number(input.proposedValue);
    var comps = validComps(input.comps);
    var prices = comps.map(function (c) { return c.price; });
    var compMedian = prices.length ? median(prices) : null;

    var target = assessed;
    var method = 'No reduction supported by the inputs yet.';
    if (compMedian !== null && compMedian < assessed) {
      target = compMedian;
      method = 'Median of ' + prices.length + ' comparable sale' + (prices.length === 1 ? '' : 's') + '.';
    }
    if (isFinite(proposed) && proposed > 0 && proposed < target) {
      target = proposed;
      method = 'Your proposed value, which is below the comparable-sales median.';
    }
    var gap = Math.max(0, assessed - target);
    var gapPercent = assessed ? (gap / assessed) * 100 : 0;

    var evidence = evidenceSummary(input.evidence);
    var priorities = [];

    if (daysLeft < 0) {
      priorities.push({ category: 'Deadline', action: 'The standard deadline may have passed. Contact the appraisal district immediately and ask about late-protest options.' });
    } else if (daysLeft <= 14) {
      priorities.push({ category: 'Deadline', action: 'File the protest now, even if your evidence is incomplete. You can supplement it before the hearing.' });
    }

    if (!evidence.selected.includes('notice')) {
      priorities.push({ category: 'Evidence', action: 'Pull the current notice of appraised value and confirm the property description, value, and protest instructions.' });
    }
    if (comps.length < 3) {
      priorities.push({ category: 'Evidence', action: 'Collect at least three recent, similar sales. More good comps beat more arguments.' });
    }
    if (gap === 0 && comps.length >= 3) {
      priorities.push({ category: 'Position', action: 'Your inputs do not support a reduction. Gather condition, repair, or equity evidence before filing.' });
    }
    if (!evidence.selected.includes('photos') && input.propertyType !== 'land') {
      priorities.push({ category: 'Evidence', action: 'Photograph deferred maintenance or condition issues the district may not have accounted for.' });
    }
    if (evidence.score < 50) {
      priorities.push({ category: 'Readiness', action: 'Your evidence file is thin. Add the missing items before the informal conference.' });
    }
    if (!priorities.length) {
      priorities.push({ category: 'Next step', action: 'File the protest, request an informal conference, and bring the evidence packet to the hearing.' });
    }

    var propertyLabel = input.propertyLabel || 'the property';
    var county = input.county || 'the county';
    var statement = [
      'I am protesting the ' + parseDate(noticeDate).getUTCFullYear() + ' appraised value of ' + propertyLabel + ' in ' + county + ' County.',
      'The district value is ' + money(assessed) + '. I request ' + money(target) + ' based on ' + (compMedian !== null ? 'a median comparable sale price of ' + money(compMedian) + ' and ' : '') + 'the evidence described below.',
      'I request an informal conference with the appraisal district before a formal ARB hearing.'
    ].join(' ');

    return {
      deadline: deadline,
      daysLeft: daysLeft,
      assessedValue: assessed,
      targetValue: target,
      gap: { amount: gap, percent: Math.round(gapPercent * 10) / 10 },
      valuation: { compMedian: compMedian, compCount: comps.length, method: method },
      evidence: evidence,
      priorities: priorities.slice(0, 5),
      statement: statement
    };
  }

  function summaryText(result) {
    var lines = [];
    lines.push('Texas Property Tax Protest Plan');
    lines.push('Deadline: ' + result.deadline + (result.daysLeft >= 0 ? ' (' + result.daysLeft + ' days left)' : ' (may have passed)'));
    lines.push('Assessed: ' + money(result.assessedValue) + ' | Target: ' + money(result.targetValue) + ' | Gap: ' + money(result.gap.amount) + ' (' + result.gap.percent + '%)');
    lines.push('Evidence readiness: ' + result.evidence.score + '/100 — ' + result.evidence.tier);
    lines.push('');
    lines.push('First actions:');
    result.priorities.forEach(function (p, i) { lines.push((i + 1) + '. [' + p.category + '] ' + p.action); });
    lines.push('');
    lines.push(result.statement);
    lines.push('');
    lines.push('Planning aid only. Verify the deadline and filing method with your appraisal district. Not legal or tax advice.');
    return lines.join('\n');
  }

  return {
    EVIDENCE: EVIDENCE,
    protestDeadline: protestDeadline,
    daysBetween: daysBetween,
    assess: assess,
    summaryText: summaryText,
    money: money
  };
});
