import { Telegraf, Markup } from 'telegraf';
import { GigaChat, detectImage } from 'gigachat';
import { Agent } from 'node:https';
import sharp from 'sharp';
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
// УТИЛИТА: Сжатие картинки до 50KB
// ============================================
async function compressImage(buffer) {
  const originalSize = buffer.length;
  console.log(`📊 Оригинальный размер: ${(originalSize / 1024).toFixed(1)} KB`);
  
  // Сжимаем до 400px и качество 30% — должно быть ~30-50KB
  const compressed = await sharp(buffer)
    .resize(400, 400, { 
      fit: 'inside',
      withoutEnlargement: true
    })
    .jpeg({ quality: 30, mozjpeg: true })
    .toBuffer();
  
  console.log(`✅ Сжатый размер: ${(compressed.length / 1024).toFixed(1)} KB (экономия ${((1 - compressed.length / originalSize) * 100).toFixed(0)}%)`);
  
  return compressed;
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

  let heartbeat;
  try {
    console.log('🎨 Запрос к GigaChat...');
    const startTime = Date.now();

    // Heartbeat — показываем что бот жив
    heartbeat = setInterval(() => {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
      console.log(`⏳ Жду ответ GigaChat... ${elapsed} сек`);
    }, 15000);

    // Запрос к GigaChat с retry (на случай 500 от Сбера)
    let resp;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        console.log(`🔄 Попытка ${attempt}/3...`);
        resp = await Promise.race([
          giga.chat({
            messages: [{ role: 'user', content: PROMPT }],
            function_call: 'auto',
          }),
          new Promise((_, reject) => 
            setTimeout(() => reject(new Error('GigaChat timeout (180s)')), 180000)
          )
        ]);
        break; // Успех — выходим из цикла
      } catch (err) {
        console.error(`❌ Попытка ${attempt} не удалась:`, err.message || err);
        if (attempt === 3) throw err;
        console.log('⏳ Жду 5 сек перед повтором...');
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }

    clearInterval(heartbeat);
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

    const buffer = await compressImage(Buffer.from(imageData.content, 'binary'));

    const textCaption = content
      .replace(/<img\s+src="[^"]+"\s+fuse="true"\s*\/?>/g, '')
      .trim();

    // Удаляем "Рисую..."
    try { await ctx.deleteMessage(); } catch {}

    // Отправка сжатой картинки в Telegram
    console.log('📤 Отправляю сжатую картинку в Telegram...');
    
    // Пробуем через Telegraf
    for (let i = 1; i <= 3; i++) {
      try {
        console.log(`📤 Попытка ${i}/3 (через Telegraf)...`);
        await ctx.replyWithPhoto(
          { source: buffer },
          {
            caption: textCaption || 'Love is... 🤍',
            ...keyboard,
          }
        );
        console.log('✅ Картинка отправлена!');
        break;
      } catch (error) {
        console.error(`❌ Попытка ${i} не удалась:`, error.message);
        if (i === 3) {
          // Если Telegraf не работает — пробуем напрямую через axios
          console.log('🔄 Пробую через axios напрямую...');
          try {
            const FormData = (await import('form-data')).default;
            const form = new FormData();
            form.append('chat_id', ctx.chat.id);
            form.append('photo', buffer, { filename: 'love-is.jpg', contentType: 'image/jpeg' });
            form.append('caption', textCaption || 'Love is... 🤍');
            
            const axios = (await import('axios')).default;
            await axios.post(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, form, {
              headers: form.getHeaders(),
              timeout: 30000,
              maxContentLength: Infinity,
              maxBodyLength: Infinity,
            });
            console.log('✅ Отправлено через axios!');
            
            // Отправляем кнопку отдельно
            await ctx.reply('Love is...', keyboard);
            break;
          } catch (axiosError) {
            console.error('❌ Axios тоже не работает:', axiosError.message);
            throw axiosError;
          }
        }
        await new Promise(resolve => setTimeout(resolve, 3000));
      }
    }

    console.log('✅ Готово!');
  } catch (error) {
    if (heartbeat) clearInterval(heartbeat);
    console.error('❌ Ошибка:', error);
    console.error('❌ Message:', error.message);
    console.error('❌ Status:', error.status || error.statusCode);
    console.error('❌ Data:', JSON.stringify(error.data || error.response?.data, null, 2));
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
