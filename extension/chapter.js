(() => {
  if (globalThis.studeoTool) return;
  const query = (root, selector) => [...root.querySelectorAll(selector)];
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(read, timeout = 5000) {
    const end = Date.now() + timeout;
    do {
      const result = read();
      if (result) return result;
      await pause(60);
    } while (Date.now() < end);
    throw Error("Studeo did not finish opening the requested control. Try capturing again.");
  }
  const button = name => document.querySelector('[data-button="' + name + '"]');
  const currentPage = () => location.pathname;
  let run;
  let busy = false;

  async function chapterGlossary() {
    const glossaries = new Set();
    const panel = '[data-section-side-content="glossary"]';
    const toggle = button("toggle-section-side-content-glossary");
    if (toggle) {
      if (!document.querySelector(panel)?.getClientRects().length) toggle.click();
      try {
        const rows = await until(() => {
          const entries = query(document, panel + " table tbody > tr");
          return entries.length && entries;
        });
        for (const row of rows) {
          const cells = [...row.cells].map(cell => cell.textContent.trim());
          if (cells.length >= 2 && cells.every(Boolean)) glossaries.add(cells.join(" = "));
        }
      } catch {
        // Use the ordinary missing-glossary warning when the panel has no table.
      }
      return glossaries;
    }
    for (const el of query(document,'[data-component=glossary],[data-glossary],section[aria-label="Sanasto" i],section[aria-label="Glossary" i]')) {
      if (el.innerText.trim()) glossaries.add(el.innerText.trim());
    }
    return glossaries;
  }
  async function cards() {
    if (!button("filter-assigned-exercises")?.getClientRects().length) button("toggle-section-side-content-exercises")?.click();
    const filter = await until(() => button("filter-assigned-exercises"));
    if (filter.getAttribute("aria-pressed") !== "true") filter.click();
    await until(() => button("filter-assigned-exercises")?.getAttribute("aria-pressed") === "true");
    const selector = '[data-list="section-exercises"] [data-component="exercise-card"]';
    await until(() => document.querySelector('[data-list="section-exercises"]'));
    button("open-all-exercises")?.click();
    await pause(300);
    let list = query(document, selector).filter(e => e.dataset.exerciseStatus === "assigned");
    if (list.some(e => e.dataset.expanded === "false")) {
      button("open-all-exercises")?.click();
      await until(() => list.every(e => !e.isConnected || e.dataset.expanded !== "false"));
      list = query(document, selector).filter(e => e.dataset.exerciseStatus === "assigned");
    }
    return list;
  }
  function textWithFields(root, markers) {
    const copy = root.cloneNode(true);
    const originals = [root, ...query(root,"*")];
    const clones = [copy, ...query(copy,"*")];
    originals.forEach((node,i) => {
      if (markers.has(node)) clones[i].replaceWith(" [" + markers.get(node) + "] ");
      else if (node.matches("script,style,[hidden],[aria-hidden=true],button")) clones[i].remove();
      else if (node.matches("p,li,div,tr,br,h1,h2,h3,h4")) clones[i].append("\n");
    });
    return copy.textContent.replace(/[ \t]+/g," ").replace(/\n\s*\n/g,"\n").trim();
  }
  function comboControl(el) { return el.closest(".tbl-select") || el.parentElement; }
  async function options(el) {
    if (el.tagName === "SELECT") return [...el.options].filter(o=>o.value && !o.disabled).map(o=>o.text.trim());
    el.focus();
    el.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",keyCode:40,bubbles:true}));
    const list = await until(() => document.getElementById(el.getAttribute("aria-controls")), 1200);
    return query(list,'[role=option]');
  }
  function closeMenu(el) {
    el.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",keyCode:27,bubbles:true}));
    el.blur();
  }
  const targetSelector = '[data-element="TARGET"],[data-element="MATCH"]';
  function matchLabels(card) {
    return query(card,'[data-element="LABEL_WRAPPER"] [data-element="LABEL"]');
  }
  function occupied(el) {
    if (el.matches(targetSelector)) return Boolean(el.textContent.trim());
    if (el.matches('[role=combobox]')) return !!comboControl(el).querySelector(".select__single-value,.select__multi-value") || !!comboControl(el).querySelector('input[type=hidden]')?.value;
    if (el.matches('[type=radio]') && el.name) {
      return query(el.form || el.closest('[data-component=exercise-card]'), 'input[type=radio]').some(other => other.name === el.name && other.checked);
    }
    if (el.matches('[type=checkbox],[type=radio]')) return el.checked;
    return !!el.value;
  }
  async function capture() {
    run = undefined;
    const glossaries = await chapterGlossary();
    const items = await cards(), fields = new Map(), warnings = [], exercises = [];
    for (const card of items) {
      const id = card.dataset.exerciseId, title = card.dataset.exerciseTitle;
      const panel = card.querySelector('[data-ta-panel=exercise]');
      const body = card.dataset.exerciseType === "matching" ? panel : panel?.querySelector('[id^=exercise-container-]') || panel;
      const markers = new Map(), questions = [], passages = [];
      for (const link of body ? query(body,'a[href]') : []) {
        const url = new URL(link.href, location.href);
        const fragment = url.pathname === location.pathname && url.origin === location.origin && url.hash;
        const target = fragment && document.getElementById(url.hash.slice(1));
        if (target && !body.contains(target) && target.innerText.trim()) passages.push(target.innerText.trim());
        else if (!target) warnings.push(title + ": linked material was not captured (" + link.textContent.trim() + ").");
      }
      const media = body && query(body,'audio,video,iframe,img:not([aria-hidden=true])').length;
      if (media) warnings.push(title + ": check media context.");
      if (body) {
        const controls = query(body,'input[type=text],textarea,select,input[role=combobox],input[type=checkbox],input[type=radio],[data-element="TARGET"],[data-element="MATCH"]');
        for (const [i,el] of controls.entries()) {
          const matching = el.matches(targetSelector);
          const key = id + "." + (matching ? el.dataset.value : i+1);
          const combo = el.matches('[role=combobox],select');
          const toggle = el.matches('[type=checkbox],[type=radio]');
          const kind = matching ? "match" : combo ? "choice" : toggle ? "toggle" : "text";
          let choices = matching ? matchLabels(card).map(label => label.textContent.trim()) : undefined;
          if (combo && !el.disabled) {
            try { choices = (await options(el)).map(o=>typeof o === "string" ? o : o.textContent.trim()); }
            catch { warnings.push(key + ": choices unavailable."); choices = []; }
            finally { if (el.matches('[role=combobox]')) closeMenu(el); }
          }
          markers.set(el.matches('[role=combobox]') ? comboControl(el) : el,key);
          fields.set(key,{el,card,kind,choices});
          const label = (el.getAttribute("aria-labelledby") || "").split(/\s+/).map(id => document.getElementById(id)?.textContent.trim()).filter(Boolean).join(" ");
          questions.push({id:key,kind,choices,label,existing:occupied(el),disabled:el.disabled || el.readOnly && !combo});
        }
      }
      if (!questions.length) warnings.push(title + ": no supported answer fields.");
      const source = body ? textWithFields(body,markers) : "";
      const exercise = {title,passages,source,questions};
      if (/word[ -]order|sanaj.rjestys/i.test(title + " " + source)) {
        const rows = new Map();
        for (const [node,key] of markers) {
          const field = fields.get(key);
          if (field.kind !== "choice") continue;
          const row = node.closest("li,tr") || node.closest("p") || node.parentElement;
          if (!rows.has(row)) rows.set(row, []);
          rows.get(row).push(key);
          if (occupied(field.el)) {
            const question = questions.find(q => q.id === key);
            question.currentWord = field.el.selectedOptions?.[0]?.textContent.trim()
              || comboControl(field.el).querySelector(".select__single-value")?.textContent.trim();
          }
        }
        exercise.wordOrderRows = [...rows].map(([row,fields]) => ({
          sentence: textWithFields(row,markers), fields
        }));
      }
      exercises.push(exercise);
    }
    if (!glossaries.size && !/^\s*(?:\d+[. ]+)?Grammar(?:\s*[-?|]|$)/i.test(document.title)) warnings.push("Assignment glossary unavailable. Check whether a separate glossary is needed.");
    const captureId = crypto.randomUUID();
    const data = {captureId,glossary:[...glossaries],exercises,warnings};
    const orderInstructions = exercises.some(exercise => exercise.wordOrderRows?.length)
      ? " For each wordOrderRows entry, solve the whole sentence first, including its fixed words and punctuation. Choose the neutral textbook order when several readings are grammatical. In ordinary statements keep the subject, verb and complement together, put frequency adverbs after main-verb be or before other main verbs, and normally place a location phrase last. Preserve question inversion and explicit modifiers of a noun. Map the resulting words left to right to the listed field IDs. Check each against that slot's choices and read the complete sentence back before returning JSON."
      : "";
    const prompt = 'Complete the marked English exercises. Use the chapter glossary for vocabulary and translations when answering the exercises. Preserve the wording required by each question. Bracketed IDs locate answer fields. Follow the language requested for each blank. Skip existing or disabled fields and any question missing a required passage, glossary, image or audio. Return only one JSON object with captureId copied exactly and answers as an object keyed by field ID. For text use the missing text only. For choice and match use the exact listed option string. Use each matching label only once per exercise. For toggle use true or false. Omit uncertain answers.' + orderInstructions + '\n\n' + JSON.stringify(data,null,2);
    run = {captureId,path:currentPage(),fields,prompt,warnings,count:items.length,reply:""};
    return status();
  }
  function status() {
    if (!run || currentPage() !== run.path) return {};
    return {count:run.count,prompt:run.prompt,warnings:run.warnings,reply:run.reply,fields:run.fields.size};
  }
  function plan(raw) {
    if (!run || run.path !== currentPage()) throw Error("Capture this chapter first.");
    run.reply = raw;
    let data;
    try { data = JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,"")); }
    catch { throw Error("Paste one complete JSON reply."); }
    if (data?.captureId !== run.captureId) throw Error("This reply belongs to a different capture.");
    if (!data.answers || typeof data.answers !== "object" || Array.isArray(data.answers)) throw Error("Expected an answers object.");
    const ready = [], skipped = [];
    for (const key of Object.keys(data.answers)) if (!run.fields.has(key)) skipped.push(key+" unknown");
    for (const [key,f] of run.fields) {
      const value = data.answers[key], el = f.el;
      if (!el.isConnected || !f.card.contains(el) || el.disabled || (el.readOnly && f.kind==="text")) skipped.push(key+" unavailable");
      else if (occupied(el)) skipped.push(key+" preserved");
      else if (f.kind==="toggle" ? typeof value!=="boolean" : typeof value!=="string" || !value.trim() || (["choice","match"].includes(f.kind) && f.choices?.filter(v=>v===value).length!==1)) skipped.push(key+" missing or invalid");
      else ready.push({key,f,value});
    }
    const uses = new Map();
    for (const {f,value} of ready) {
      if (f.kind === "match") {
        const pair = JSON.stringify([f.card.dataset.exerciseId,value]);
        uses.set(pair,(uses.get(pair) || 0) + 1);
      }
    }
    const unique = ready.filter(({key,f,value}) => {
      if (f.kind !== "match" || uses.get(JSON.stringify([f.card.dataset.exerciseId,value])) === 1) return true;
      skipped.push(key+" repeated matching label");
      return false;
    });
    return {ready:unique,skipped};
  }
  async function fill(raw) {
    const {ready,skipped} = plan(raw);
    let applied = 0;
    for (const {key,f,value} of ready) {
      const el=f.el;
      try {
        if (!el.isConnected || occupied(el) || currentPage()!==run.path) throw Error();
        if (f.kind==="match") {
          const label = matchLabels(f.card).filter(node => node.textContent.trim() === value);
          if (label.length !== 1) throw Error();
          label[0].click();
          await pause(40);
          const target = query(f.card,targetSelector).find(node => node.dataset.value === el.dataset.value);
          if (!target || occupied(target)) throw Error();
          target.click();
          await until(() => query(f.card,targetSelector).some(node => node.dataset.value === el.dataset.value && node.textContent.trim() === value), 900);
        } else if (f.kind==="toggle") { if (value) el.click(); if(el.checked!==value) throw Error(); }
        else if (el.matches('[role=combobox]')) {
          try {
            const matches=(await options(el)).filter(o=>o.textContent.trim()===value);
            if(matches.length!==1) throw Error();
            matches[0].click();
            await until(()=>occupied(el),700);
          } finally { closeMenu(el); }
        } else {
          const proto = Object.getPrototypeOf(el);
          const target = el.tagName==="SELECT" ? [...el.options].find(o=>o.text.trim()===value)?.value : value;
          if(target===undefined) throw Error();
          Object.getOwnPropertyDescriptor(proto,"value").set.call(el,target);
          for (const event of ["input","change"]) el.dispatchEvent(new Event(event,{bubbles:true}));
          if(el.value!==target) throw Error();
        }
        applied++;
      } catch { skipped.push(key+" could not fill"); }
    }
    return {applied,skipped};
  }
  globalThis.studeoTool = async (action,raw) => {
    if (busy) throw Error("A chapter operation is running.");
    busy=true;
    try {
      if(action==="capture") return await capture();
      if(action==="preview") {const result=plan(raw);return {matched:result.ready.length,skipped:result.skipped};}
      if(action==="fill") return await fill(raw);
      if(action==="end") run=undefined;
      return status();
    } finally {busy=false;}
  };
})();
