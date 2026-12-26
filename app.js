(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const S = window.WishStore;
  let category = 'all';
  let hideTaken = false;
  let modalBusy = false;
  let toastTimer;
  let startedAt = Date.now();
  const dialog = $('#dialog');

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function plural(n, forms) {
    const a = n % 100, b = n % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b === 1) return forms[0];
    if (b >= 2 && b <= 4) return forms[1];
    return forms[2];
  }
  function toast(message) {
    const t = $('#toast');
    t.textContent = message;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
  }

  function renderFilters() {
    const root = $('#filters');
    root.replaceChildren();
    [{id:'all',label:'Все'}, ...WISHLIST.categories].forEach(c => {
      const b = el('button', 'filter' + (category === c.id ? ' active' : ''), c.label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(category === c.id));
      b.dataset.filter = c.id;
      b.addEventListener('click', () => {
        category = c.id;
        renderFilters(); render();
        const next = [...root.querySelectorAll('button')].find(x => x.dataset.filter === c.id);
        if (next) next.focus({preventScroll:true});
      });
      root.append(b);
    });
  }

  const thumbs = new Map();
  function thumbnail(item) {
    if (thumbs.has(item.id)) return thumbs.get(item.id);
    const button=el('button','thumb');
    button.type='button';
    button.setAttribute('aria-label','Посмотреть фото: '+item.title);
    const img=el('img');
    img.src='./img/'+item.id+'.jpg';
    img.alt=item.title;
    img.width=80; img.height=80;
    img.decoding='async';
    button.append(img);
    button.addEventListener('click',()=>{
      const wrap=el('div','preview');
      const title=el('h2','',item.title);title.id='dialog-title';
      const big=el('img');big.src=img.src;big.alt=item.title;
      wrap.append(big,title);
      openDialog(wrap);
    });
    thumbs.set(item.id,button);
    return button;
  }

  function card(item) {
    const r=S.get(item.id);
    const mine=S.isMine(item.id);
    const st=S.status();
    const c=el('article','card'+(r?' reserved':'')+(mine?' mine':''));
    c.dataset.id=item.id;
    c.append(thumbnail(item));

    const body=el('div','card-body');
    body.append(el('h3','',item.title));
    if(item.url){
      const a=el('a','item-link','Посмотреть модель ↗');
      a.href=item.url; a.target='_blank'; a.rel='noopener noreferrer';
      body.append(a);
    }
    if(item.author || item.tag==='Книги'){
      const meta=el('div','card-meta');
      if(item.author)meta.append(el('span','author',item.author));
      meta.append(el('span','tag',item.tag));
      body.append(meta);
    }
    if(r){
      body.append(el('div','reserved-by',(r.name?'Забил(а): '+r.name:'Забито тайно')+(mine?' · ваша бронь':'')));
    }
    c.append(body);

    const actions=el('div','card-actions');
    if(r){
      actions.append(el('span','badge taken','Забито'));
      const cancel=el('button','cancel-link','Снять');
      cancel.type='button';cancel.dataset.action='cancel';
      cancel.setAttribute('aria-label','Снять бронь: '+item.title);
      cancel.addEventListener('click',()=>openCancel(item));
      actions.append(cancel);
    }else{
      const b=el('button','reserve','Занять');
      b.type='button';b.dataset.action='reserve';
      b.setAttribute('aria-label','Занять: '+item.title);
      b.disabled=!st.writable;
      b.addEventListener('click',()=>openReserve(item));
      actions.append(b);
    }
    c.append(actions);
    return c;
  }

  let hasCached=false;
  function render(){
    const st=S.status();
    if(st.online)hasCached=true;
    const total=WISHLIST.items.length;
    const taken=WISHLIST.items.filter(i=>S.get(i.id)).length;
    if(taken)hasCached=true;
    $('#counter').textContent=hasCached?'свободно '+(total-taken)+' из '+total:'всего '+total;

    const notice=$('#notice');
    if(!st.writable && (st.online || Date.now()-startedAt>=6000)){
      notice.hidden=false;
      notice.textContent='Нет стабильной связи. Показаны последние известные статусы; бронирование станет доступно после восстановления соединения.';
    }else notice.hidden=true;

    const active=document.activeElement;
    const focusCard=active && active.closest ? active.closest('.card') : null;
    const focusId=focusCard?focusCard.dataset.id:null;
    const focusAction=focusCard?active.dataset.action:null;

    const root=$('#catalog');
    const frag=document.createDocumentFragment();
    let visible=0;
    WISHLIST.categories.forEach(c=>{
      if(category!=='all' && category!==c.id)return;
      const list=WISHLIST.items.filter(i=>i.cat===c.id && (!hideTaken || !S.get(i.id)));
      if(!list.length)return;
      const section=el('section','category');
      section.dataset.category=c.id;
      section.append(el('h2','',c.label));
      const rows=el('div','list');
      list.forEach(i=>rows.append(card(i)));
      section.append(rows);
      visible+=list.length;
      frag.append(section);
    });
    if(!visible){
      frag.append(el('div','empty','Здесь все подарки уже забиты.'));
    }
    root.replaceChildren(frag);
    if(focusId && !dialog.open){
      const next=[...root.querySelectorAll('.card')].find(c=>c.dataset.id===focusId);
      const btn=next && (focusAction ? next.querySelector('[data-action="'+focusAction+'"]') : next.querySelector('.thumb'));
      if(btn && !btn.disabled)btn.focus({preventScroll:true});
    }
  }

  function closeDialog() {
    if (modalBusy) return;
    dialog.close();
  }
  function openDialog(content) {
    $('#dialog-content').replaceChildren(content);
    if (!dialog.open) dialog.showModal();
  }
  function field(labelText, input, hint) {
    const wrap = el('div','field');
    const label = el('label','',labelText);
    label.htmlFor = input.id;
    const optional = el('span','optional','необязательно');
    label.append(optional);
    wrap.append(label,input);
    if (hint) wrap.append(el('p','hint',hint));
    return wrap;
  }
  function pinInput() {
    const input = el('input');
    input.id='pin'; input.name='pin'; input.type='text';
    input.inputMode='numeric'; input.autocomplete='off';
    input.maxLength=4; input.pattern='[0-9]{4}';
    input.placeholder="Например, 1234";
    input.addEventListener('input',()=>{input.value=input.value.replace(/\D/g,'').slice(0,4);});
    return input;
  }

  function openReserve(item) {
    const form = el('form','modal-form');
    form.append(el('p','eyebrow','Бронирование подарка'));
    const title=el('h2','',item.title); title.id='dialog-title';
    form.append(title);
    if(item.author) form.append(el('p','modal-author',item.author));
    form.append(el('p','modal-intro','Подарок будет отмечен как занятый для всех, кто откроет этот вишлист.'));

    const name=el('input');
    name.id='guest-name'; name.type='text'; name.maxLength=60;
    name.placeholder='Тайный друг'; name.autocomplete='off';

    const anonLabel=el('label','anon');
    const anon=el('input'); anon.type='checkbox'; anon.id='anonymous'; anon.checked=true;
    const anonText=el('span');
    anonText.append(el('strong','','Сохранить сюрприз'),el('span','','Ваше имя нигде не будет сохранено или показано.'));
    anonLabel.append(anon,anonText);

    const nameField=field('Ваше имя',name,'Оставьте пустым, чтобы остаться тайным другом.');
    nameField.hidden=true;
    anon.addEventListener('change',()=>{
      nameField.hidden=anon.checked;
      if(!anon.checked) name.focus();
    });
    form.append(anonLabel,nameField);

    const pin=pinInput();
    form.append(field('Код для отмены брони',pin,'Четыре цифры — чтобы снять бронь с другого устройства. В этом браузере код не понадобится.'));
    const error=el('p','form-error'); error.setAttribute('role','alert'); error.hidden=true;
    const submit=el('button','primary','Занять'); submit.type='submit';
    form.append(error,submit);

    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(modalBusy)return;
      error.hidden=true;
      if(pin.value && !/^\d{4}$/.test(pin.value)){
        error.textContent='Введите ровно четыре цифры или оставьте поле пустым.';
        error.hidden=false; pin.focus(); return;
      }
      setBusy(form,true,'Сохраняем…');
      try {
        await S.reserve(item.id,anon.checked?'':name.value.trim(),pin.value);
        setBusy(form,false);
        dialog.close(); render();
        toast('Готово! Подарок забит за вами.');
      } catch(err) {
        setBusy(form,false);
        error.textContent=err.message || 'Не удалось сохранить бронь.';
        error.hidden=false; render();
      }
    });
    openDialog(form);
  }

  function openCancel(item) {
    const r=S.get(item.id);
    if(!r){toast('Этот подарок уже свободен.');return;}
    const mine=S.isMine(item.id);
    const form=el('form','modal-form');
    form.append(el('p','eyebrow','Отмена бронирования'));
    const title=el('h2','','Снять бронь?');title.id='dialog-title';
    form.append(title,el('p','modal-item',item.title));
    let pin=null;
    if(mine){
      form.append(el('p','modal-intro','Подарок снова станет свободным, и его сможет выбрать кто-то другой.'));
    } else if(r.pinHash){
      form.append(el('p','modal-intro','Введите код из четырёх цифр, который вы задали при бронировании.'));
      pin=pinInput();
      const f=field('Код для отмены брони',pin);
      f.querySelector('.optional').remove();
      pin.required=true;
      form.append(f);
    } else {
      form.append(el('p','modal-intro','Эту бронь можно снять только в том браузере, из которого заняли подарок: код для отмены не был задан.'));
    }
    const error=el('p','form-error');error.setAttribute('role','alert');error.hidden=true;
    form.append(error);
    if(mine || r.pinHash){
      const submit=el('button','primary','Снять бронь');submit.type='submit';form.append(submit);
    }
    const back=el('button','secondary',mine || r.pinHash ? 'Оставить бронь' : 'Понятно');
    back.type='button';back.addEventListener('click',closeDialog);form.append(back);
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(modalBusy)return;
      error.hidden=true;
      setBusy(form,true,'Снимаем бронь…');
      try{
        await S.cancel(item.id,pin?pin.value:'');
        setBusy(form,false);dialog.close();render();
        toast('Бронь снята. Подарок снова свободен.');
      }catch(err){
        setBusy(form,false);
        error.textContent=err.message || 'Не удалось снять бронь.';
        error.hidden=false;render();
      }
    });
    openDialog(form);
  }

  function setBusy(form,busy,label){
    modalBusy=busy;
    const submit=form.querySelector('[type="submit"]');
    if(submit){
      if(busy){submit.dataset.original=submit.textContent;submit.textContent=label;}
      else if(submit.dataset.original)submit.textContent=submit.dataset.original;
    }
    form.querySelectorAll('button,input').forEach(n=>n.disabled=busy);
    $('#close-dialog').disabled=busy;
  }

  $('#close-dialog').addEventListener('click',closeDialog);
  dialog.addEventListener('cancel',e=>{if(modalBusy)e.preventDefault();});
  dialog.addEventListener('click',e=>{
    if(e.target===dialog){
      const rect=dialog.getBoundingClientRect();
      if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)closeDialog();
    }
  });
  $('#hide-taken').addEventListener('change',e=>{hideTaken=e.target.checked;render();});
  renderFilters();
  S.subscribe(render);
  render();
  S.start();
  setTimeout(render,6100);
})();
