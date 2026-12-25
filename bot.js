import { Telegraf } from 'telegraf';
import { GigaChat, detectImage } from 'gigachat';
import { Agent } from 'node:https';
import dotenv from 'dotenv';

dotenv.config();

// ============================================
// КОНФИГУРАЦИЯ
// ============================================
const BOT_TOKEN = process.env.BOT_TOKEN;

if (!BOT_TOKEN) {
  console.error('❌ BOT_TOKEN не задан! Создай .env файл по примеру .env.example');
  process.exit(1);
}

if (!process.env.GIGACHAT_CREDENTIALS) {
  console.error('❌ GIGACHAT_CREDENTIALS не задан! Получи ключ на developers.sber.ru');
  process.exit(1);
}

// ============================================
// ИНИЦИАЛИЗАЦИЯ
// ============================================
const bot = new Telegraf(BOT_TOKEN);

// Отключаем проверку сертификата Сбера (их корневой сертификат не всегда в доверенных)
const httpsAgent = new Agent({
  rejectUnauthorized: false,
});

const giga = new GigaChat({
  timeout: 600,
  model: 'GigaChat',
  httpsAgent: httpsAgent,
  // credentials подтянется из переменной окружения GIGACHAT_CREDENTIALS автоматически
});

// Получаем токен при старте, чтобы первый запрос не тормозил
giga.updateToken().then(() => {
  console.log('🔑 GigaChat токен получен');
}).catch((err) => {
  console.warn('⚠️ Не удалось получить токен при старте (получится при первом запросе):', err.message);
});

// ============================================
// ХРАНИЛИЩЕ СТИЛЕЙ (в памяти, по userId)
// ============================================
const userStyles = new Map();

const STYLES = {
  realism: { name: '🖼 Реализм', prompt: 'фотореалистичный стиль, высокая детализация, 8k, профессиональная фотография' },
  anime: { name: '🌸 Аниме', prompt: 'стиль аниме, японская анимация, яркие насыщенные цвета' },
  oil: { name: '🎨 Масло', prompt: 'стиль масляной живописи, как Василий Кандинский, мазки кистью видны' },
  watercolor: { name: '💧 Акварель', prompt: 'акварельная живопись, мягкие переходы, полупрозрачные цвета' },
  cyberpunk: { name: '🌃 Киберпанк', prompt: 'киберпанк стиль, неоновые огни, футуристичный город, дождь' },
  '3d': { name: '🧊 3D Рендер', prompt: '3D рендер, octane render, высокая детализация, unreal engine 5' },
  sketch: { name: '✏️ Скетч', prompt: 'карандашный скетч, чёрно-белый рисунок, штриховка, детализация' },
};

// ============================================
// КОМАНДЫ
// ============================================

// /start — приветствие
bot.start((ctx) => {
  ctx.reply(
    '🎨 *Привет! Я бот для генерации картинок через GigaChat*\n\n' +
    '📝 Как пользоваться:\n' +
    '/imagine `<описание>` — сгенерировать картинку\n' +
    '/style — выбрать стиль рисования\n\n' +
    '💡 Пример: `/imagine кот в космосе, цифровой арт`\n\n' +
    '🧠 Бот использует нейросеть GigaChat от Сбера (Kandinsky)',
    { parse_mode: 'Markdown' }
  );
});

// /help — помощь
bot.help((ctx) => {
  ctx.reply(
    '🤖 *Команды бота:*\n\n' +
    '/start — приветствие\n' +
    '/imagine `<промпт>` — генерация картинки\n' +
    '/style — выбор стиля\n\n' +
    '🎨 Доступные стили:\n' +
    '• 🖼 Реализм\n' +
    '• 🌸 Аниме\n' +
    '• 🎨 Масло (Кандинский)\n' +
    '• 💧 Акварель\n' +
    '• 🌃 Киберпанк\n' +
    '• 🧊 3D рендер\n' +
    '• ✏️ Скетч\n\n' +
    '💡 Совет: чем подробнее опишешь — тем лучше результат!',
    { parse_mode: 'Markdown' }
  );
});

// /style — выбор стиля
bot.command('style', (ctx) => {
  ctx.reply(
    '🎨 *Выбери стиль генерации:*',
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '🖼 Реализм', callback_data: 'style_realism' },
            { text: '🌸 Аниме', callback_data: 'style_anime' },
          ],
          [
            { text: '🎨 Масло', callback_data: 'style_oil' },
            { text: '💧 Акварель', callback_data: 'style_watercolor' },
          ],
          [
            { text: '🌃 Киберпанк', callback_data: 'style_cyberpunk' },
            { text: '🧊 3D Рендер', callback_data: 'style_3d' },
          ],
          [
            { text: '✏️ Скетч', callback_data: 'style_sketch' },
            { text: '🔄 Сбросить', callback_data: 'style_reset' },
          ],
        ],
      },
    }
  );
});

// Обработка выбора стиля
bot.action(/style_(.+)/, (ctx) => {
  const styleKey = ctx.match[1];
  const userId = ctx.from.id;

  if (styleKey === 'reset') {
    userStyles.delete(userId);
    ctx.answerCbQuery();
    ctx.editMessageText('✅ Стиль сброшен. Буду генерировать без дополнительных указаний.');
    return;
  }

  const style = STYLES[styleKey];
  if (!style) return;

  userStyles.set(userId, style);
  ctx.answerCbQuery();
  ctx.editMessageText(`✅ Стиль установлен: ${style.name}\n\nТеперь используй /imagine для генерации!`);
});

// /imagine — генерация картинки
bot.command('imagine', async (ctx) => {
  const prompt = ctx.message.text.replace('/imagine', '').trim();

  if (!prompt) {
    return ctx.reply('❌ Укажи описание картинки!\n\nПример: `/imagine розовый кот в космосе`', {
      parse_mode: 'Markdown',
    });
  }

  // Получаем стиль пользователя (если выбран)
  const userId = ctx.from.id;
  const userStyle = userStyles.get(userId);
  const stylePrompt = userStyle ? userStyle.prompt : '';

  // Формируем полный промпт
  const fullPrompt = stylePrompt
    ? `Нарисуй: ${prompt}. Стиль: ${stylePrompt}`
    : `Нарисуй: ${prompt}`;

  // Системный промпт
  const systemPrompt = stylePrompt
    ? `Ты — профессиональный художник-иллюстратор. ${stylePrompt}. Создавай детализированные, качественные изображения по запросу пользователя.`
    : 'Ты — профессиональный художник-иллюстратор. Создавай детализированные, качественные изображения по запросу пользователя.';

  // Отправляем сообщение о генерации
  const loadingMsg = await ctx.reply('🎨 Генерирую картинку... Подожди 10-30 секунд ⏳');

  try {
    // Запрос в GigaChat
    const resp = await giga.chat({
      messages: [
        {
          role: 'system',
          content: systemPrompt,
        },
        {
          role: 'user',
          content: fullPrompt,
        },
      ],
      function_call: 'auto',
    });

    const content = resp.choices[0]?.message?.content || '';

    // Извлекаем UUID картинки из ответа
    const detectedImage = detectImage(content);

    if (!detectedImage || !detectedImage.uuid) {
      await ctx.deleteMessage(loadingMsg.message_id);
      return ctx.reply(
        '😔 Не удалось сгенерировать картинку. Возможно, запрос был отклонён модерацией.\n\n' +
        '💡 Попробуй:\n' +
        '• Переформулировать запрос\n' +
        '• Использовать другой стиль\n' +
        '• Написать промпт на русском языке'
      );
    }

    // Скачиваем картинку по UUID
    const imageData = await giga.getImage(detectedImage.uuid);

    // Удаляем сообщение "генерирую..."
    await ctx.deleteMessage(loadingMsg.message_id);

    // Отправляем картинку в чат
    await ctx.replyWithPhoto(
      { source: Buffer.from(imageData.content, 'binary') },
      {
        caption: `🎨 *${prompt}*${userStyle ? `\nСтиль: ${userStyle.name}` : ''}`,
        parse_mode: 'Markdown',
      }
    );
  } catch (error) {
    console.error('Ошибка генерации:', error);
    try {
      await ctx.deleteMessage(loadingMsg.message_id);
    } catch {}
    ctx.reply(`❌ Ошибка при генерации: ${error.message || 'Неизвестная ошибка'}\n\nПопробуй ещё раз через несколько секунд.`);
  }
});

// Обработка обычных текстовых сообщений — подсказка
bot.on('text', (ctx) => {
  ctx.reply(
    '💡 Чтобы сгенерировать картинку, используй команду:\n\n' +
    '`/imagine <описание>`\n\n' +
    'Например: `/imagine закат над морем`',
    { parse_mode: 'Markdown' }
  );
});

// ============================================
// ЗАПУСК БОТА
// ============================================
console.log('🤖 Бот запускается...');
bot.launch();
console.log('✅ Бот успешно запущен и слушает сообщения!');
console.log('📝 Команды: /start, /imagine, /style');

// Graceful stop
const stop = () => {
  console.log('\n🛑 Останавливаю бота...');
  bot.stop('SIGTERM');
  process.exit(0);
};

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
