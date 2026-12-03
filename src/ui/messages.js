const fields =
  'title tagline start help sound rules home skip left right push guard you pause resume hold win lose draw edge time sudden shared counters again loading retry error overtime release'.split(
    ' ',
  );
const rows = {
  ja: 'マーモットバトル|若葉をめぐる、前足の押し合い。|餌を取り合う|遊び方|音|左右の前足を別々に使います。上段をタップすると半歩押します。相手が肩を出したら同じ操作欄の下段を押し続け、印が沈んだら指を離して1歩返しましょう。4歩押し出すか、30秒で優勢なら勝ちです。|ホーム|導入を飛ばす|左前足|右前足|押す|踏ん張る|あなた|一時停止|再開|踏ん張っていた足の下段に指を戻してください。|若葉を手に入れた！|相手が若葉を手に入れた|引き分け|押し出し|時間切れの優勢|延長で決着|若葉を分け合った|押し返し成功|もう一戦|草地を準備中…|再試行|草地を読み込めませんでした。|延長戦|離して返す',
  en: 'Marmot Battle|Two marmots. One tender sprout.|Contest the sprout|How to play|Sound|Use each paw independently. Tap the upper button to push half a step. Hold the lower button on the threatened side, then release when the mark sinks to return a full step. Push four steps or lead after 30 seconds to win.|Home|Skip intro|Left paw|Right paw|Push|Brace|You|Pause|Resume|Hold the lower button again for each braced paw.|The sprout is yours!|Your rival took the sprout|Draw|Pushed out|Ahead at time|Overtime point|You shared the sprout|Counters|Rematch|Preparing the meadow…|Retry|Could not load the meadow.|Overtime|Release to counter',
  es: 'Batalla de marmotas|Dos marmotas y un brote tierno.|Disputar el brote|Cómo jugar|Sonido|Controla cada pata por separado. Arriba empujas medio paso. Mantén abajo en el lado amenazado y suelta al hundirse la marca para devolver un paso. Gana al empujar cuatro pasos o llevar ventaja tras 30 segundos.|Inicio|Saltar|Pata izquierda|Pata derecha|Empujar|Resistir|Tú|Pausa|Continuar|Vuelve a mantener abajo cada pata que resistía.|¡El brote es tuyo!|Tu rival tomó el brote|Empate|Fuera del terreno|Ventaja al final|Punto en prórroga|Compartisteis el brote|Contraataques|Revancha|Preparando el prado…|Reintentar|No se pudo cargar el prado.|Prórroga|Suelta para devolver',
  'pt-BR':
    'Batalha de marmotas|Duas marmotas e um broto.|Disputar o broto|Como jogar|Som|Use cada pata separadamente. Em cima, empurre meio passo. Segure embaixo no lado ameaçado e solte quando a marca baixar para devolver um passo. Vença empurrando quatro passos ou liderando após 30 segundos.|Início|Pular|Pata esquerda|Pata direita|Empurrar|Resistir|Você|Pausa|Continuar|Segure de novo embaixo para cada pata em defesa.|O broto é seu!|O rival pegou o broto|Empate|Empurrão para fora|Vantagem no tempo|Ponto na prorrogação|Vocês dividiram o broto|Contra-ataques|Revanche|Preparando o campo…|Tentar de novo|Falha ao carregar o campo.|Prorrogação|Solte para revidar',
  'zh-Hans':
    '旱獭对决|两只旱獭争夺一株嫩芽。|争夺嫩芽|玩法|声音|左右前爪可分开操作。点上方按钮推半步。对手出肩时按住对应侧下方按钮，标记下沉时松手即可反推一步。推出四步，或在30秒结束时领先，即可获胜。|主页|跳过|左前爪|右前爪|推|抵住|你|暂停|继续|请重新按住刚才防守一侧的下方按钮。|你得到了嫩芽！|对手得到了嫩芽|平局|推出边界|时间到时领先|加时得分|一起分享嫩芽|反推成功|再来一场|正在准备草地…|重试|草地加载失败。|加时赛|松手反推',
  'zh-Hant':
    '旱獺對決|兩隻旱獺爭奪一株嫩芽。|爭奪嫩芽|玩法|聲音|左右前爪可分開操作。點上方按鈕推半步。對手出肩時按住對應側下方按鈕，標記下沉時放手即可反推一步。推出四步，或在30秒結束時領先，即可獲勝。|首頁|略過|左前爪|右前爪|推|抵住|你|暫停|繼續|請重新按住剛才防守一側的下方按鈕。|你得到了嫩芽！|對手得到了嫩芽|平手|推出邊界|時間到時領先|延長賽得分|一起分享嫩芽|反推成功|再來一場|正在準備草地…|重試|草地載入失敗。|延長賽|放手反推',
  fr: 'Duel de marmottes|Deux marmottes pour une jeune pousse.|Disputer la pousse|Règles|Son|Utilisez chaque patte séparément. En haut, poussez d’un demi-pas. Maintenez le bouton du bas du côté menacé et relâchez quand le repère descend pour rendre un pas. Gagnez avec quatre pas ou avec une avance après 30 secondes.|Accueil|Passer|Patte gauche|Patte droite|Pousser|Résister|Vous|Pause|Reprendre|Maintenez à nouveau le bouton du bas de chaque patte en défense.|La pousse est à vous !|Votre rival a pris la pousse|Égalité|Sortie du terrain|Avance au temps|Point en prolongation|La pousse est partagée|Ripostes|Rejouer|Préparation du pré…|Réessayer|Impossible de charger le pré.|Prolongation|Relâchez pour riposter',
  de: 'Murmeltierduell|Zwei Murmeltiere, ein junger Trieb.|Um den Trieb kämpfen|Spielregeln|Ton|Steuere jede Pfote einzeln. Oben schiebst du einen halben Schritt. Halte unten auf der bedrohten Seite und lass los, wenn die Marke sinkt. So konterst du einen ganzen Schritt. Vier Schritte oder ein Vorsprung nach 30 Sekunden bringen den Sieg.|Startseite|Überspringen|Linke Pfote|Rechte Pfote|Schieben|Stemmen|Du|Pause|Fortsetzen|Halte unten erneut für jede abgestützte Pfote.|Der Trieb gehört dir!|Dein Gegner hat den Trieb|Unentschieden|Hinausgeschoben|Vorsprung bei Ablauf|Punkt in Verlängerung|Ihr teilt den Trieb|Konter|Revanche|Wiese wird geladen…|Erneut versuchen|Wiese konnte nicht geladen werden.|Verlängerung|Zum Kontern loslassen',
  ko: '마멋 대결|새싹 하나를 두고 벌이는 앞발 대결.|먹이 쟁탈전|게임 방법|소리|양쪽 앞발을 따로 조작하세요. 위 버튼을 누르면 반걸음 밉니다. 상대가 어깨를 내밀면 해당 쪽 아래 버튼을 누르고 있다가 표시가 내려갈 때 떼면 한 걸음 되밀어요. 네 걸음을 밀거나 30초가 끝날 때 앞서면 승리합니다.|홈|건너뛰기|왼쪽 앞발|오른쪽 앞발|밀기|버티기|나|일시 정지|계속|버티던 앞발의 아래 버튼을 다시 누르세요.|새싹을 차지했어요!|상대가 새싹을 차지했어요|무승부|밀어내기|시간 종료 우세|연장전 득점|새싹을 나눴어요|되밀기 성공|다시 대결|풀밭 준비 중…|다시 시도|풀밭을 불러올 수 없어요.|연장전|떼서 되밀기',
  ru: 'Поединок сурков|Два сурка и один росток.|Бороться за росток|Как играть|Звук|Управляйте лапами отдельно. Сверху — толчок на полшага. Зажмите нижнюю кнопку со стороны атаки. Когда метка опустится, отпустите, чтобы оттолкнуть на шаг. Для победы вытесните соперника на четыре шага или ведите в счёте через 30 секунд.|Главная|Пропустить|Левая лапа|Правая лапа|Толкать|Упереться|Вы|Пауза|Продолжить|Снова зажмите нижнюю кнопку каждой защищавшейся лапы.|Росток ваш!|Соперник забрал росток|Ничья|Вытеснение|Перевес по времени|Очко в продлении|Росток поделён|Ответные толчки|Реванш|Загрузка поляны…|Повторить|Не удалось загрузить поляну.|Доп. время|Отпустите для ответа',
  it: 'Duello di marmotte|Due marmotte per un germoglio.|Contendi il germoglio|Come si gioca|Suono|Usa le zampe separatamente. In alto spingi di mezzo passo. Tieni premuto in basso sul lato minacciato e rilascia quando il segno scende per respingere di un passo. Vinci con quattro passi o in vantaggio dopo 30 secondi.|Home|Salta|Zampa sinistra|Zampa destra|Spingi|Resisti|Tu|Pausa|Riprendi|Tieni di nuovo premuto in basso per ogni zampa in difesa.|Il germoglio è tuo!|Il rivale ha preso il germoglio|Pareggio|Fuori campo|Vantaggio allo scadere|Punto ai supplementari|Avete condiviso il germoglio|Risposte riuscite|Rivincita|Preparazione del prato…|Riprova|Impossibile caricare il prato.|Supplementari|Rilascia per respingere',
  id: 'Duel Marmot|Dua marmot, satu tunas muda.|Perebutkan tunas|Cara bermain|Suara|Gerakkan tiap kaki depan secara terpisah. Ketuk atas untuk mendorong setengah langkah. Tahan bawah di sisi serangan, lalu lepas saat tanda turun untuk membalas satu langkah. Menang dengan empat langkah atau unggul setelah 30 detik.|Beranda|Lewati|Kaki kiri|Kaki kanan|Dorong|Tahan|Kamu|Jeda|Lanjutkan|Tahan lagi tombol bawah untuk setiap kaki yang bertahan.|Tunas itu milikmu!|Lawan merebut tunas|Seri|Terdorong keluar|Unggul saat waktu habis|Poin perpanjangan|Kalian berbagi tunas|Balasan berhasil|Tanding lagi|Menyiapkan padang…|Coba lagi|Padang gagal dimuat.|Perpanjangan|Lepas untuk membalas',
  tr: 'Dağ sıçanı düellosu|İki dağ sıçanı, tek filiz.|Filiz için yarış|Nasıl oynanır|Ses|Ön patileri ayrı kullan. Üste dokunarak yarım adım it. Tehdit altındaki tarafta alt düğmeyi basılı tut. İşaret çökünce bırakıp bir adım geri it. Dört adım iterek ya da 30 saniye sonunda önde kalarak kazan.|Ana sayfa|Geç|Sol pati|Sağ pati|İt|Dayan|Sen|Duraklat|Devam|Savunan her pati için alt düğmeye yeniden basılı tut.|Filiz senin!|Rakibin filizi aldı|Berabere|Dışarı itildi|Süre sonunda önde|Uzatmada puan|Filizi paylaştınız|Karşı itişler|Tekrar oyna|Çayır hazırlanıyor…|Yeniden dene|Çayır yüklenemedi.|Uzatma|Karşı itmek için bırak',
  vi: 'Marmot tranh mầm|Hai chú marmot và một mầm non.|Tranh mầm non|Cách chơi|Âm thanh|Dùng riêng từng chân trước. Chạm nút trên để đẩy nửa bước. Giữ nút dưới ở phía bị đẩy rồi thả khi dấu hiệu hạ xuống để đẩy trả một bước. Đẩy bốn bước hoặc dẫn trước sau 30 giây để thắng.|Trang chủ|Bỏ qua|Chân trái|Chân phải|Đẩy|Trụ|Bạn|Tạm dừng|Tiếp tục|Giữ lại nút dưới của từng chân đang trụ.|Mầm non là của bạn!|Đối thủ đã giành mầm non|Hòa|Đẩy ra ngoài|Dẫn trước khi hết giờ|Ghi điểm hiệp phụ|Cùng chia mầm non|Lần đẩy trả|Đấu lại|Đang tải đồng cỏ…|Thử lại|Không tải được đồng cỏ.|Hiệp phụ|Thả để đẩy trả',
  th: 'ศึกมาร์มอต|มาร์มอตสองตัวกับยอดอ่อนหนึ่งยอด|ชิงยอดอ่อน|วิธีเล่น|เสียง|ใช้เท้าหน้าแต่ละข้างแยกกัน แตะปุ่มบนเพื่อดันครึ่งก้าว กดปุ่มล่างด้านที่ถูกดันค้างไว้ แล้วปล่อยเมื่อเครื่องหมายยุบลงเพื่อดันกลับหนึ่งก้าว ดันสี่ก้าวหรือเป็นฝ่ายนำเมื่อครบ 30 วินาทีเพื่อชนะ|หน้าหลัก|ข้าม|เท้าซ้าย|เท้าขวา|ดัน|ยัน|คุณ|พัก|เล่นต่อ|กดปุ่มล่างของเท้าที่กำลังยันอีกครั้ง|คุณได้ยอดอ่อน!|คู่แข่งได้ยอดอ่อน|เสมอ|ดันออกนอกเขต|นำเมื่อหมดเวลา|แต้มต่อเวลา|แบ่งยอดอ่อนกัน|ดันกลับสำเร็จ|แข่งอีกครั้ง|กำลังเตรียมทุ่งหญ้า…|ลองอีกครั้ง|โหลดทุ่งหญ้าไม่สำเร็จ|ต่อเวลา|ปล่อยเพื่อดันกลับ',
};
export const languages = {
  ja: '日本語',
  en: 'English',
  es: 'Español',
  'pt-BR': 'Português',
  'zh-Hans': '简体中文',
  fr: 'Français',
  de: 'Deutsch',
  ko: '한국어',
  ru: 'Русский',
  it: 'Italiano',
  'zh-Hant': '繁體中文',
  id: 'Indonesia',
  tr: 'Türkçe',
  vi: 'Tiếng Việt',
  th: 'ไทย',
};
export const messages = Object.fromEntries(
  Object.entries(rows).map(([lang, row]) => {
    const words = row.split('|');
    if (words.length !== fields.length) throw Error('Missing translation: ' + lang);
    return [lang, Object.fromEntries(fields.map((key, i) => [key, words[i]]))];
  }),
);
export function initialLanguage(saved, locales) {
  if (Object.hasOwn(messages, saved)) return saved;
  for (const tag of locales) {
    if (/^zh/i.test(tag)) return /Hant|TW|HK|MO/i.test(tag) ? 'zh-Hant' : 'zh-Hans';
    if (/^pt\b/i.test(tag)) return 'pt-BR';
    const base = tag.toLowerCase().split('-')[0];
    if (Object.hasOwn(messages, base)) return base;
  }
  return 'en';
}

export const go = {
  ja: '開始！',
  en: 'Go!',
  es: '¡Ya!',
  'pt-BR': 'Já!',
  'zh-Hans': '开始！',
  'zh-Hant': '開始！',
  fr: 'Allez !',
  de: 'Los!',
  ko: '시작!',
  ru: 'Начали!',
  it: 'Via!',
  id: 'Mulai!',
  tr: 'Başla!',
  vi: 'Bắt đầu!',
  th: 'เริ่ม!',
};
