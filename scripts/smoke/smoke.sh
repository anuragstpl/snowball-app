#!/usr/bin/env bash
# Smoke test on an emulator: add four debts, set the budget, compare strategies, use your
# own order, pay one debt off, then the payments list and settings.
PKG=com.anuragstpl.snowball
source "$(dirname "$0")/${SMOKE_HEAD:-head.sh}"
shot 01-empty
connect
W='const w=ms=>new Promise(r=>setTimeout(r,ms));'
js "JSON.stringify({banner: getComputedStyle(document.documentElement).getPropertyValue('--banner'), top: getComputedStyle(document.documentElement).getPropertyValue('--top'), hero: document.getElementById('hero').innerText})"
js "(async()=>{$W const add=async(n,b,a,m)=>{document.getElementById('btn-add-debt').click(); await w(500); document.getElementById('f-name').value=n; document.getElementById('f-bal').value=b; document.getElementById('f-apr').value=a; document.getElementById('f-min').value=m; document.getElementById('f-save').click(); await w(1500);}; await add('Store card','640','24.9','35'); await add('Student loan','3900','4.5','60'); await add('Credit card','4280','21.5','110'); await add('Car loan','9600','6.9','285'); return document.getElementById('hero').innerText})()"
js "(async()=>{$W document.getElementById('budget-amt').click(); await w(500); document.getElementById('b-amt').value='650'; document.getElementById('b-save').click(); await w(1500); return document.getElementById('hero').innerText + ' | ' + document.querySelector('.methods').innerText})()"
sleep 2; shot 02-plan
js "(async()=>{$W document.querySelector('[data-strategy=avalanche]').click(); await w(1500); return document.getElementById('hero').innerText})()"
shot 03-avalanche
js "(async()=>{$W document.querySelector('[data-strategy=custom]').click(); await w(1500); document.querySelector('[data-tab=debts]').click(); await w(600); document.querySelector('[data-move=\"1\"]').click(); await w(1500); return document.getElementById('debt-list').innerText.slice(0,300)})()"
shot 04-debts-own-order
js "(async()=>{$W document.querySelector('[data-strategy=snowball]').click(); await w(1500); return document.getElementById('debt-label').innerText})()"
shot 05-debts
js "(async()=>{$W document.getElementById('btn-log-2').click(); await w(600); document.getElementById('p-amt').value='640'; document.getElementById('p-save').click(); await w(800); return document.getElementById('toast').innerText})()"
shot 06-paid-off
sleep 3
js "(async()=>{$W document.querySelector('[data-tab=payments]').click(); await w(800); return document.getElementById('pay-list').innerText.slice(0,200)})()"
shot 07-payments
js "(async()=>{$W document.querySelector('[data-tab=plan]').click(); await w(500); document.getElementById('btn-settings').click(); await w(800); return document.getElementById('sheet').innerText.slice(0,200)})()"
shot 08-settings
js "(async()=>{$W document.getElementById('s-export').click(); await w(2500); return 'share sheet'})()"
shot 09-share
adb shell input keyevent KEYCODE_BACK; sleep 2
adb shell am force-stop "$PKG"; sleep 1
adb shell am start -W -n "$PKG/.MainActivity"; sleep 10
connect
js "document.getElementById('hero').innerText"
shot 10-reopened
finish
