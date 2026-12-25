import { Telegraf, Markup } from 'telegraf';
import { GigaChat, detectImage } from 'gigachat';
import { Agent } from 'node:https';
import axios from 'axios';
import FormData from 'form-data';
import dotenv from 'dotenv';

dotenv.config();

// ============================================
// КОНФИГУРАЦИЯ
// ============================================
const BOT_TOKEN = process.env.BOT_TOKEN;

if (!BOT_TOKEN) {
  console.error('❌ BOT_TOKEN не задан!');
  process.exit(1);
}

if (!process.env.GIGACHAT_CREDENTIALS) {
  console.error('❌ GIGACHAT_CREDENTIALS не задан!');
  process.exit(1);
}

// ============================================
// ИНИЦИАЛИЗАЦИЯ
// ============================================
const bot = new Telegraf(BOT_TOKEN, {
  handlerTimeout: 300000,
});

const giga = new GigaChat({
  timeout: 600,
  model: 'GigaChat',
  httpsAgent: new Agent({ rejectUnauthorized: false }),
});

bot.catch((err, ctx) => {
  console.error('❌ Ошибка в боте:', err.message);
  try {
    ctx.reply('❌ Ошибка... Попробуй ещё раз!', keyboard);
  } catch {}
});

giga.updateToken().then(() => {
  console.log('🔑 GigaChat токен получен');
}).catch((err) => {
  console.warn('⚠️ Токен получится при первом запросе:', err.message);
});

// ============================================
// ПРОМПТ
// ============================================
const PROMPT = `Нарисуй вкладыш из жвачки "Love is..." в стиле 1990-х годов.

СТИЛЬ (строго как оригинал):
- Акварельный рисунок, пастельные нежные тона (розовый, голубой, персиковый)
- Два персонажа: парень и девушка, милые, упрощённые, с большими головами
- Вверху надпись "Love is..." розовым курсивом
- Ниже — ситуация на русском языке
- Минималистичный светлый фон, прямоугольник с закруглёнными краями
- Мягкие акварельные разводы, атмосфера нежности 90-х

ПРИДУМАЙ ситуацию сам (каждый раз новую!):
Сделай её разнообразной — романтичной, бытовой, смешной, ироничной, абсурдной или трогательной.
Формат: "Love is... [фраза на русском, 5-10 слов]"

ВАЖНО:
1. Напиши текст ситуации
2. Нарисуй вкладыш с этим текстом
3. Текст должен быть читаемым на рисунке`;

// ============================================
// КНОПКА
// ============================================
const keyboard = Markup.inlineKeyboard([
  Markup.button.callback('Love is...', 'generate'),
]);

// ============================================
// ЗАГРУЗКА НА TELEGRAPH (Telegram CDN)
// ============================================
async function uploadToTelegraph(buffer) {
  const form = new FormData();
  form.append('file', buffer, {
    filename: 'image.jpg',
    contentType: 'image/jpeg',
  });

  const response = await axios.post('https://telegra.ph/upload', form, {
    headers: form.getHeaders(),
    timeout: 60000,
  });

  if (response.data && response.data[0] && response.data[0].src) {
    return 'https://telegra.ph' + response.data[0].src;
  }

  throw new Error('Telegraph upload failed: ' + JSON.stringify(response.data));
}

// ============================================
// КОМАНДЫ
// ============================================

bot.start((ctx) => {
  ctx.reply('Love is...', keyboard);
});

// ============================================
// ГЕНЕРАЦИЯ
// ============================================

bot.action('generate', async (ctx) => {
  try {
    await ctx.answerCbQuery();
  } catch (e) {
    console.warn('answerCbQuery error:', e.message);
  }

  try {
    await ctx.editMessageText('Рисую...');
  } catch (e) {
    console.warn('editMessageText error:', e.message);
  }

  try {
    console.log('🎨 Запрос к GigaChat...');
    const startTime = Date.now();

    const resp = await Promise.race([
      giga.chat({
        messages: [{ role: 'user', content: PROMPT }],
        function_call: 'auto',
      }),
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error('GigaChat timeout (120s)')), 120000)
      )
    ]);

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`✅ GigaChat ответил за ${elapsed} сек`);

    const content = resp.choices[0]?.message?.content || '';
    const detectedImage = detectImage(content);

    if (!detectedImage || !detectedImage.uuid) {
      console.log('❌ Картинка не сгенерирована. Ответ:', content.substring(0, 200));
      await ctx.reply('😔 Не получилось... Попробуй ещё раз!', keyboard);
      return;
    }

    console.log('📥 Скачиваю картинку:', detectedImage.uuid);
    const imageData = await giga.getImage(detectedImage.uuid);

    if (!imageData || !imageData.content) {
      console.error('❌ imageData пустой');
      await ctx.reply('❌ Не удалось получить картинку...', keyboard);
      return;
    }

    const buffer = Buffer.from(imageData.content, 'binary');
    console.log('📦 Buffer:', buffer.length, 'байт');

    const textCaption = content
      .replace(/<img\s+src="[^"]+"\s+fuse="true"\s*\/?>/g, '')
      .trim();

    // Загружаем на Telegraph (Telegram CDN)
    console.log('☁️ Загружаю на Telegraph...');
    const imageUrl = await uploadToTelegraph(buffer);
    console.log('✅ URL:', imageUrl);

    // Удаляем "Рисую..."
    try { await ctx.deleteMessage(); } catch {}

    // Отправляем по URL (маленький запрос — не обрывается)
    console.log('📤 Отправляю по URL...');
    await ctx.replyWithPhoto(imageUrl, {
      caption: textCaption || 'Love is... 🤍',
      ...keyboard,
    });

    console.log('✅ Готово!');
  } catch (error) {
    console.error('❌ Ошибка:', error.message);
    console.error('Stack:', error.stack);
    try { await ctx.deleteMessage(); } catch {}
    await ctx.reply('❌ Ошибка... Попробуй ещё раз!', keyboard);
  }
});

// ============================================
// ЗАПУСК
// ============================================
console.log('🤖 Бот запускается...');
bot.launch();
console.log('✅ Бот запущен!');

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
