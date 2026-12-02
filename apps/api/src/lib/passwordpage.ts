/** The one screen a person with a temporary password can use. Plain HTML served by the API; no build step, nothing external. */
export const PASSWORD_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Choose your password</title><style>
body{margin:0;background:#F4EFE6;color:#111;font:16px system-ui,sans-serif}main{max-width:24rem;margin:10vh auto;padding:0 1rem}
h1{font:700 1.5rem Georgia,serif}label{display:block;margin:1rem 0 .25rem;font-weight:600}
input{width:100%;box-sizing:border-box;padding:.65rem;border:2px solid #111;border-radius:6px;background:#fbf8f2;font:inherit}
button{margin-top:1.25rem;padding:.7rem 1.2rem;border:2px solid #111;border-radius:6px;background:#111;color:#F4EFE6;font:inherit;font-weight:700}
#msg{margin-top:1rem;font-weight:600}</style></head><body><main>
<h1>Choose your password</h1><p>Your temporary password works once. Pick your own to continue: 12 characters or more.</p>
<form id="f"><label for="c">Temporary password</label><input id="c" type="password" autocomplete="current-password" required>
<label for="n">New password</label><input id="n" type="password" autocomplete="new-password" minlength="12" required>
<label for="m">New password again</label><input id="m" type="password" autocomplete="new-password" minlength="12" required>
<button type="submit">Save and continue</button><p id="msg" role="alert"></p></form></main><script>
const $=(i)=>document.getElementById(i);
$("f").addEventListener("submit",async(e)=>{e.preventDefault();const msg=$("msg");
if($("n").value!==$("m").value){msg.textContent="The two new passwords are different.";return;}
msg.textContent="Saving…";
try{const r=await fetch("/v1/auth/password",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({current:$("c").value,next:$("n").value})});
if(r.ok){location.assign("/");return;}
if(r.status===401){location.assign("/admin/");return;}
const j=await r.json().catch(()=>({}));msg.textContent=(j.details&&j.details[0]&&"The new password needs 12 characters or more.")||j.message||"That did not work. Try again.";
}catch{msg.textContent="The server cannot be reached. Check your connection and try again.";}});
</script></body></html>`;
