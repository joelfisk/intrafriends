# HMT

En enkel, mobilanpassad sida för en privat grupp. Medlemmar loggar in med e-post och lösenord och kan dela text och bilder i ett gemensamt flöde, lägga till händelser i kalendern och hålla en gemensam lista med filmrecensioner. Det finns inga profilsidor.

**Ingen installation av Node eller andra program behövs.** Webbplatsens filer är vanliga HTML-, CSS- och JavaScript-filer. För att inloggningen och det gemensamma flödet ska fungera behöver ni ett Supabase-projekt och en plats att publicera sidan på.

## 1. Skapa databasen

1. Skapa ett projekt på [Supabase](https://supabase.com/). Välj ett säkert databaslösenord och spara det på en säker plats.
2. Öppna **SQL Editor**, skapa en ny fråga och klistra in innehållet i `supabase.sql`. Kör frågan. Den skapar flödet, kalendern, bildlagringen och regler som kräver inloggning.
3. I **Authentication → Sign In / Providers** och inställningarna för användare: stäng av **nya registreringar** och **anonym inloggning**. Kontrollera att e-postinloggning är aktiverad. Inställningarnas namn och placering kan ändras av Supabase.
4. Skapa sedan ett konto per vän i **Authentication → Users → Add user**. Ange e-post och lösenord och bekräfta e-postadressen om du skapar kontot manuellt. Dela lösenord på ett säkert sätt. E-postadressen visas som avsändare på inläggen.

Stängd registrering är viktig: annars kan vem som helst skapa ett konto och läsa flödet. Alla inloggade medlemmar kan läsa alla inlägg och bilder. Bara den som skapade ett inlägg kan redigera eller ta bort det.

### Redigera kommentarer i flödet

Kör [supabase-kommentarhistorik.sql](supabase-kommentarhistorik.sql) efter [supabase-social.sql](supabase-social.sql). Den som skrev kommentaren kan välja **Redigera**. Alla som kan läsa kommentaren kan fälla ut **Redigerad · Visa historik** för att se tidigare texter med tidsstämplar. Historiken raderas tillsammans med kommentaren, även för Snapchat-poster.

### Kalenderkommentarer och emojireaktioner

Kör [supabase-reaktioner.sql](supabase-reaktioner.sql) i Supabase SQL Editor när kalender- och filmtabellerna, [supabase-social.sql](supabase-social.sql) och [supabase-reels.sql](supabase-reels.sql) finns på plats. Skriptet kan köras igen. Befintliga hjärtan och Reels-reaktioner följer med. Om du installerar om de tidigare SQL-skripten, kör reaktionsskriptet sist.

Medlemmar som kan läsa en kalenderhändelse kan också kommentera den. Kommentarerna visas under deltagarsvaren. Reaktioner ändrar inte närvarosvaret. Inlägg, klipp, recensioner, kalenderhändelser och kommentarer har en gemensam emojiväljare. Tryck på plus för att söka på svenska eller välja kategori. En liten triangel markerar emojier med hudtoner. Välj samma reaktion igen för att ta bort den eller en annan för att byta. Klicka på antalet för att se vilka som reagerat.

Publicera även `reactions.js`, `emoji-sv.json` och `EMOJIBASE-LICENSE.txt`. Den svenska listan hämtas lokalt när väljaren öppnas och bygger på emojibase-data 18.0.0. Utseendet och stödet för nya emojier varierar med enhetens teckensnitt.

### Aktivera Snapchat-poster i flödet

Kör [supabase-snapchat.sql](supabase-snapchat.sql) i Supabase SQL Editor efter grundtabellerna och eventuell [supabase-social.sql](supabase-social.sql). Kör skriptet igen om sociala tabeller läggs till senare. Kontrollera i Supabase Cron att jobbet `hmt-expire-snap-posts` är aktivt och att körningarna lyckas. Skriptet aktiverar tillägget `pg_cron` och behöver köras med projektets administratörsbehörighet.

Markera **Publicera som Snapchat-post** före publicering. Servern sätter tidsgränsen till 12 timmar efter publicering. Redigering ändrar inte sluttiden. Utgångna poster spärras vid tidsgränsen. Jobbet körs varje minut och raderar posterna med tillhörande bilder, kommentarer, hjärtan och notiser. Tillfälliga bilder lagras i databasen och räknas mot dess lagringsutrymme. Vanliga bilder fortsätter använda Storage.

Raderingen gäller den aktiva databasen. Säkerhetskopior kan finnas kvar enligt projektets lagringstid. Skärmdumpar och kopior som andra redan har sparat kan inte återkallas.

### Aktivera Reels corner

Kör [supabase-reels.sql](supabase-reels.sql) i Supabase SQL Editor för både nya och befintliga projekt. Publicera även `reels.js` tillsammans med webbplatsens övriga filer. Fliken använder egna tabeller för klipp, reaktioner och kommentarer. Endast inloggade medlemmar kan läsa och publicera. Den som delat ett klipp kan ta bort det tillsammans med alla tillhörande kommentarer och reaktioner.

Klistra in en direktlänk från Instagram, YouTube eller TikTok och lägg till en valfri text. För korta TikTok-länkar försöker webbläsaren hämta videoadressen från TikTok. Om det misslyckas kan du kopiera den fullständiga adressen med `/video/` från webbläsaren. Videorna spelas upp hos respektive leverantör. När spelaren laddas ansluter besökarens webbläsare till den externa tjänsten. Öppna originallänken om klippet kräver inloggning eller saknar stöd för inbäddning.

### Prenumerera på HMT-kalendern

1. Kontrollera att kalendern finns och att nya registreringar och anonym inloggning är avstängda. Kör [supabase-kalender-prenumeration.sql](supabase-kalender-prenumeration.sql) i Supabase SQL Editor.
2. Skapa Edge-funktionen `calendar-feed` i Supabase Dashboard och klistra in [index.ts](supabase/functions/calendar-feed/index.ts). Stäng av **Verify JWT** enbart för den här funktionen och publicera. Kalenderappar skickar ingen HMT-session. Funktionen kontrollerar i stället den personliga länken vid varje hämtning. Den använder serverns inbyggda `SUPABASE_URL` och `SUPABASE_SERVICE_ROLE_KEY`. Lägg aldrig servernyckeln i webbplatsens filer.
3. Öppna **Kalender → Synka kalendern → Skapa personlig länk**. Välj Apple Kalender eller kopiera länken. I [Google Kalender](https://support.google.com/calendar/answer/37100?hl=sv) lägger du till länken på datorn under **Andra kalendrar → + → Från webbadress** och väljer kalendern på Android. I [Outlook på webben](https://support.microsoft.com/sv-se/outlook/import-or-subscribe-to-a-calendar-in-outlook-com-or-outlook-on-the-web) väljer du **Lägg till kalender → Prenumerera från webben**. En filimport ger bara en ögonblicksbild.
4. Kontrollera att en heldag och en tidsbestämd händelse visas. Tider tolkas i Europe/Stockholm och visas i mottagarens tidszon. Kalenderappen styr uppdateringsintervallet. Svar och redigering görs i HMT.

Länken ger läsåtkomst till hela kalenderns rubriker, beskrivningar och datum, oavsett svar. Den delas med den kalenderleverantör du väljer och kan förekomma i serverloggar. Behandla den som ett lösenord. Vid läcka, välj **Stäng av länken på alla enheter**, skapa en ny och lägg till den på nytt. En avstängning hindrar framtida hämtningar men raderar inte sparade kopior.

### Aktivera redigering i ett befintligt projekt

Om databasen redan finns: öppna **SQL Editor** i Supabase, skapa en ny fråga, klistra in hela innehållet i `supabase-bilder-och-borttagning.sql` och kör den. Det uppdaterar behörigheterna utan att ta bort inlägg, även om du redan har kört `supabase-redigera.sql`. I nya projekt ingår reglerna redan i `supabase.sql`.

Via **Redigera** kan varje medlem ändra texten, byta eller ta bort bilden, eller ta bort hela sitt inlägg. Att ta bort ett inlägg kräver bekräftelse och går inte att ångra. Bilden raderas separat från lagringen efter att inlägget har uppdaterats eller tagits bort. Om det misslyckas visas en varning och bilden kan behöva tas bort manuellt i Supabase Storage. Vid avbrott kan bilder bli kvar utan koppling till inlägg; de är fortfarande tillgängliga för uppladdaren och projektets administratörer och kan behöva tas bort manuellt. Kontrollera inlägget innan du försöker igen efter ett nätverksfel.

För att formatera text i nya eller befintliga inlägg, markera texten och välj **B** för fetstil, **I** för kursiv eller **Normal** för vanlig text. Texten får vara högst 2 000 tecken. Äldre inlägg med vanlig text visas som tidigare.

Om databasen redan finns, kör också innehållet i `supabase-textformatering.sql` som en ny fråga i **SQL Editor**. Den lägger till ett fält för formatering utan att ändra befintliga inlägg. I nya projekt ingår detta redan i `supabase.sql`.

### Aktivera kalendern i ett befintligt projekt

Öppna **SQL Editor**, skapa en ny fråga, klistra in hela innehållet i `supabase-kalender.sql` och kör den. Den skapar kalendern utan att ändra inlägg eller bilder. I nya projekt ingår kalendern redan i `supabase.sql`.

Alla inloggade medlemmar kan se och skapa händelser. Bara personen som skapade en händelse kan redigera eller ta bort den.

### Aktivera Film i ett befintligt projekt

Öppna **SQL Editor**, skapa en ny fråga, klistra in hela innehållet i `supabase-filmer.sql` och kör den. Den skapar filmlistan utan att ändra befintliga inlägg, bilder eller kalenderhändelser. Om du redan har kört en tidigare version av filmsidans SQL-fråga kör du den uppdaterade frågan igen; den gör även premiäråret valfritt. I nya projekt ingår tabellen redan i `supabase.sql`.

Alla inloggade kan läsa recensioner och lägga till egna. Skaparen kan redigera eller ta bort sin recension. Listan kan sökas och filtreras efter genre och gruppens betyg. När TMDb-sökningen är aktiverad väljer man filmen därifrån; titel, omslag och genre fylls i automatiskt. Det enda man skriver själv är sitt betyg och sin recension. Äldre värden för premiärår, speltid, regissör och åldersgräns lämnas kvar i befintliga databastabeller men används inte av sidan.

### Aktivera TMDb-sökning för filmaffischer

Affischer söks från TMDb när en recension skapas eller redigeras. Om databasen redan finns, kör först den uppdaterade `supabase-filmer.sql`-frågan ovan så att posterna kan sparas.

1. Skapa ett TMDb-konto och ansök om en **API Read Access Token** i kontots API-inställningar.
2. I Supabase Dashboard öppnar du **Edge Functions → Deploy a new function → Via Editor**. Skapa en funktion med namnet `tmdb-movie-search` och ersätt startkoden med innehållet i `supabase/functions/tmdb-movie-search/index.ts`. Deploya funktionen och låt JWT-verifiering vara påslagen.
3. I Supabase Dashboard öppnar du **Edge Function Secrets** och lägger till `TMDB_API_READ_ACCESS_TOKEN` med din token som värde. Token ska bara finnas där, aldrig i webbplatsens filer. Hemligheten läses direkt av funktionen när den körs.
4. Ladda om sidan. I Film → Skriv recension söker du på titel och väljer rätt film från träffarna. TMDb fyller i titel, genre och omslag. Därefter fyller du i ert betyg och recensionen. Om sökningen inte fungerar kan du försöka igen senare; ett nytt filminlägg behöver ett valt TMDb-resultat.

TMDb:s API är gratis för icke-kommersiellt bruk enligt deras [FAQ](https://developer.themoviedb.org/docs/faq), med krav på attribution. Film-sidan visar deras officiella logotyp och föreskrivna meddelande i avsnittet för filmkällor. Läs även [TMDb API-villkor](https://www.themoviedb.org/api-terms-of-use). Själva bilderna laddas från TMDb; sidan lagrar bara affischens sökväg. Affischreferensen upphör efter 179 dagar och rensas nästa gång Film-sidan öppnas. Då kan man söka upp filmen igen och välja ett nytt omslag.

TMDb tillhandahåller inte Rotten Tomatoes-betyg, så Film-sidan samlar inte längre in eller visar Tomatometer/Popcornmeter. Rotten Tomatoes beskriver API- och datafeed-åtkomst som licensierad; vi använder därför ingen skrapning eller inofficiell API-nyckel. Se [Rotten Tomatoes licensinformation](https://www.rottentomatoes.com/help_desk/licensing) om ni vill ansöka om officiell dataåtkomst.

### Aktivera kommentarer, hjärtan och personliga notiser

Öppna `supabase-social.sql` i Supabase SQL Editor och kör hela frågan. Den skapar tabellerna för hjärtan, kommentarer och personliga notiser tillsammans med behörigheter och triggers. Alla inloggade medlemmar kan hjärtmarkera och kommentera, och den som skrev inlägget får en notis i bjällran när någon annan kommenterar eller hjärtmarkerar. Klicka på en notis för att gå till inlägget. Notiserna kan markeras som lästa via bjällran.

### Aktivera kalenderinbjudningar och svar

Öppna `supabase-kalender-inbjudningar.sql` i Supabase SQL Editor och kör hela frågan. Den skapar inbjudningar, svar Ja/Kanske/Nej och notiser för kalenderhändelser. Skaparen av en händelse kan skriva in en väns e-postadress och bjuda in den användaren. Alla inloggade medlemmar kan också svara på en händelse direkt, även utan inbjudan. Inbjudningar och svar visas i bjällran.

## 2. Koppla sidan

1. Hitta projektets **Project URL** och publika **publishable key** eller **anon key** i Supabases anslutnings- eller API-inställningar.
2. Öppna `config.js` och klistra in värdena mellan citattecknen.
3. Öppna `index.html` i webbläsaren för att prova. Internet behövs för anslutningen och inloggningsbiblioteket.

Använd **aldrig** `service_role`, en secret key eller databaslösenordet i webbplatsens filer. Den publika nyckeln syns för alla som öppnar sidan; skyddet för innehållet kommer från databasreglerna och att registrering är avstängd.

## 3. Dela sidan med vänner

Filerna måste publiceras på en webbserver för att vännerna ska kunna öppna sidan på sina mobiler. En möjlighet är [GitHub Pages](https://docs.github.com/pages/getting-started-with-github-pages/creating-a-github-pages-site): skapa ett repository via GitHubs webbplats, ladda upp `index.html`, `styles.css`, `app.js`, `rich-text.js`, `calendar.js`, `films.js`, `reels.js`, `reactions.js`, `emoji-sv.json`, `EMOJIBASE-LICENSE.txt` och `config.js`, och aktivera Pages i repositoryts inställningar. Ingen lokal installation krävs. Använd den HTTPS-adress som GitHub visar.

Själva webbplatsens kod och publika konfiguration kan vara offentliga. Inlägg och bilder ligger separat i Supabase och kräver inloggning. Kontrollera att SQL-reglerna är aktiverade och att registrering är avstängd innan adressen delas. Bilder visas via tidsbegränsade länkar; den som fått en sådan länk kan använda den tills den går ut, även efter utloggning.

Supabase och webbhotellet kan ha begränsningar eller kostnader beroende på hur de används. Kontrollera deras aktuella villkor och ta regelbundet säkerhetskopior av innehåll ni vill behålla.