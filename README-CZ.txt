TRIPMATE V2 — STARTOVACÍ BALÍČEK

Co je uvnitř:
- index.html, styles.css, app.js: responzivní webová aplikace
- netlify/functions/plan.mjs: zabezpečená serverová funkce, která volá OpenAI Responses API a používá web search
- netlify.toml: nastavení pro Netlify

DŮLEŽITÉ:
1. API klíč nikdy nevkládej do HTML, JavaScriptu v prohlížeči ani do GitHubu.
2. Po propojení GitHubu s Netlify přidej v Netlify do Site configuration / Environment variables proměnnou OPENAI_API_KEY.
3. Volitelně lze nastavit OPENAI_MODEL. Výchozí model je gpt-5.4-mini; dostupnost a cena se mohou měnit.
4. Samotné nahrání do GitHubu web nespustí ani nenastaví API. Je potřeba propojit repozitář s Netlify a nastavit tajný klíč.
5. Výstupy AI jsou návrhy itineráře. Otevírací dobu, dopravu, ceny, dostupnost a podmínky tras je nutné před cestou ověřit.

Doporučený postup:
A. Nahraj obsah tohoto ZIPu do kořenové složky GitHub repozitáře tripmate.
B. V Netlify připoj existující web k GitHub repozitáři.
C. V Netlify nastav OPENAI_API_KEY jako environment variable.
D. Spusť nový deploy a otestuj plánovač.

Tento balíček je nový čistý základ. Nenahrazuje automaticky stávající Netlify web, dokud ho nenasadíme.
