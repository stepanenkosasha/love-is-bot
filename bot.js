import { Telegraf, Markup } from 'telegraf';
import { GigaChat, detectImage } from 'gigachat';
import { Agent } from 'node:https';
import sharp from 'sharp';
import axios from 'axios';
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

const IMGBB_API_KEY = process.env.IMGBB_API_KEY;
if (!IMGBB_API_KEY) {
  console.error('❌ IMGBB_API_KEY не задан! Получи ключ на api.imgbb.com');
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
const PROMPT = `Нарисуй вкладыш из жвачки "Love is..." (стиль 1990-х).

Требования:
- Акварель, пастельные тона (розовый, голубой)
- Парень и девушка, милые, с большими головами
- Вверху "Love is..." курсивом
- Ниже ситуация на русском (5-10 слов)
- Светлый фон, прямоугольник

Придумай новую ситуацию каждый раз (романтичную, бытовую, смешную, абсурдную).
Формат: "Love is... [фраза]"

Напиши текст и нарисуй вкладыш.`;

// ============================================
// КНОПКА
// ============================================
const keyboard = Markup.inlineKeyboard([
  Markup.button.callback('Love is...', 'generate'),
]);

// ============================================
// УТИЛИТА: Загрузка на imgbb.com
// ============================================
async function uploadToImgbb(buffer) {
  const originalSize = buffer.length;
  console.log(`📊 Размер: ${(originalSize / 1024).toFixed(1)} KB`);
  
  // Сжимаем до 800px и качество 70%
  const compressed = await sharp(buffer)
    .resize(800, 800, { 
      fit: 'inside',
      withoutEnlargement: true
    })
    .jpeg({ quality: 70 })
    .toBuffer();
  
  console.log(`✅ Сжатый размер: ${(compressed.length / 1024).toFixed(1)} KB`);
  
  // Конвертируем в base64
  const base64 = compressed.toString('base64');
  console.log('☁️ Загружаю на imgbb.com...');
  
  // Загружаем через JSON (не multipart — Render не блокирует)
  const response = await axios.post('https://api.imgbb.com/1/upload', {
    key: IMGBB_API_KEY,
    image: base64,
  }, {
    timeout: 30000,
  });
  
  if (response.data && response.data.success && response.data.data?.url) {
    const url = response.data.data.url;
    console.log('✅ URL:', url);
    return url;
  }
  
  throw new Error('imgbb upload failed: ' + JSON.stringify(response.data));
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

    // Запрос к GigaChat (одна попытка — не жжём лимит)
    const resp = await Promise.race([
      giga.chat({
        messages: [{ role: 'user', content: PROMPT }],
        function_call: 'auto',
      }),
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error('GigaChat timeout (180s)')), 180000)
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

    const textCaption = content
      .replace(/<img\s+src="[^"]+"\s+fuse="true"\s*\/?>/g, '')
      .trim();

    // Загружаем на imgbb.com (через base64 — JSON запрос, не multipart)
    const imageUrl = await uploadToImgbb(buffer);

    // Удаляем "Рисую..."
    try { await ctx.deleteMessage(); } catch {}

    // Отправляем URL в Telegram (маленький JSON запрос)
    console.log('📤 Отправляю URL в Telegram...');
    await ctx.replyWithPhoto(imageUrl, {
      caption: textCaption || 'Love is... 🤍',
      ...keyboard,
    });

    console.log('✅ Готово!');
  } catch (error) {
    if (heartbeat) clearInterval(heartbeat);
    
    // Определяем тип ошибки
    const status = error.status || error.response?.status || error.statusCode;
    
    if (status === 429) {
      console.error('❌ Лимит GigaChat исчерпан (429 Too Many Requests)');
      try { await ctx.deleteMessage(); } catch {}
      await ctx.reply(
        '⏳ Лимит генераций исчерпан.\n\nПодожди 5-10 минут и попробуй снова!',
        keyboard
      );
      return;
    }
    
    console.error('❌ Ошибка:', error.message || error);
    console.error('❌ Status:', status);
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
