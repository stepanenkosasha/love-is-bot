import { Telegraf, Markup } from 'telegraf';
import { GigaChat, detectImage } from 'gigachat';
import { Agent } from 'node:https';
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
  handlerTimeout: 300000, // 5 минут на обработку
});

const giga = new GigaChat({
  timeout: 600,
  model: 'GigaChat',
  httpsAgent: new Agent({ rejectUnauthorized: false }),
});

// Глобальный обработчик ошибок
bot.catch((err, ctx) => {
  console.error('❌ Ошибка в боте:', err.message);
  try {
    ctx.reply('❌ Ошибка... Попробуй ещё раз!', keyboard);
  } catch {}
});

// Получаем токен при старте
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
// КОМАНДЫ
// ============================================

bot.start((ctx) => {
  ctx.reply('Love is...', keyboard);
});

// ============================================
// УТИЛИТА: Отправка с retry
// ============================================
async function sendPhotoWithRetry(ctx, photo, caption, maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      console.log(`📤 Попытка отправки ${i + 1}/${maxRetries}...`);
      await ctx.replyWithPhoto(photo, { caption });
      console.log('✅ Картинка отправлена!');
      return true;
    } catch (error) {
      console.error(`❌ Попытка ${i + 1} не удалась:`, error.message);
      if (i < maxRetries - 1) {
        console.log('⏳ Жду 2 секунды перед повтором...');
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    }
  }
  return false;
}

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

    // Проверяем что данные есть
    if (!imageData || !imageData.content) {
      console.error('❌ imageData пустой или без content');
      await ctx.reply('❌ Не удалось получить картинку...', keyboard);
      return;
    }

    console.log('📊 Размер картинки:', imageData.content.length, 'байт');

    // Извлекаем текст
    const textCaption = content
      .replace(/<img\s+src="[^"]+"\s+fuse="true"\s*\/?>/g, '')
      .trim();

    // Удаляем "Рисую..."
    try { await ctx.deleteMessage(); } catch {}

    // Конвертируем в Buffer
    const buffer = Buffer.from(imageData.content, 'binary');
    console.log('📦 Buffer размер:', buffer.length, 'байт');

    // Отправляем с retry
    const success = await sendPhotoWithRetry(
      ctx,
      { source: buffer },
      {
        caption: textCaption || 'Love is... 🤍',
        ...keyboard,
      }
    );

    if (!success) {
      await ctx.reply('❌ Не удалось отправить картинку... Попробуй ещё раз!', keyboard);
    }
  } catch (error) {
    console.error('❌ Ошибка генерации:', error.message);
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
