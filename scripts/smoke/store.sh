#!/usr/bin/env bash
# Store screenshots (1080x1920): a plan with five debts, the avalanche comparison, the
# payoff order, a debt paid off, and payments.
PKG=com.anuragstpl.snowball
source "$(dirname "$0")/${SMOKE_HEAD:-head.sh}"
source "$(dirname "$0")/${STORE_HEAD:-store-head.sh}"
store_setup
W='const w=ms=>new Promise(r=>setTimeout(r,ms));'
js "(async()=>{$W const add=async(n,b,a,m)=>{document.getElementById('btn-add-debt').click(); await w(500); document.getElementById('f-name').value=n; document.getElementById('f-bal').value=b; document.getElementById('f-apr').value=a; document.getElementById('f-min').value=m; document.getElementById('f-save').click(); await w(1300);}; await add('Store card','480','26.9','30'); await add('Visa card','3240','22.4','95'); await add('Medical bill','1150','0','50'); await add('Car loan','8600','6.9','265'); await add('Student loan','12400','4.8','140'); return document.getElementById('hero').innerText})()"
js "(async()=>{$W document.getElementById('budget-amt').click(); await w(500); document.getElementById('b-amt').value='800'; document.getElementById('b-save').click(); await w(1500); document.querySelector('[data-tab=plan]')?.click(); await w(800); return document.getElementById('hero').innerText})()"
sshot 1-plan 2
js "(async()=>{$W document.querySelector('[data-strategy=avalanche]').click(); await w(1500); return document.querySelector('.methods').innerText})()"
sshot 2-avalanche 1
js "(async()=>{$W document.querySelector('[data-strategy=snowball]').click(); await w(1200); document.querySelector('[data-tab=debts]').click(); await w(1000); return document.getElementById('debt-list').innerText.slice(0,200)})()"
sshot 3-debts 1
js "(async()=>{$W document.getElementById('btn-log-2').click(); await w(600); document.getElementById('p-amt').value='480'; document.getElementById('p-save').click(); await w(450); return document.getElementById('toast').innerText})()"
sshot 4-paid-off 0
sleep 4
js "(async()=>{$W const d=(m)=>{const t=new Date(); t.setDate(t.getDate()-m); return t.toISOString().slice(0,10)}; const pay=async(i,a,days,note)=>{document.getElementById('btn-log-2').click(); await w(600); const c=document.querySelectorAll('#sheet [data-pick]')[i]; if(c){c.click(); await w(200);} document.getElementById('p-amt').value=a; document.getElementById('p-date').value=d(days); document.getElementById('p-note').value=note; document.getElementById('p-save').click(); await w(1500);}; await pay(0,'95',1,''); await pay(1,'50',3,''); await pay(0,'400',9,'Extra from bonus'); await pay(2,'265',12,''); document.querySelector('[data-tab=payments]').click(); await w(1000); return document.getElementById('pay-list').innerText.slice(0,300)})()"
sshot 5-payments 1
finish
