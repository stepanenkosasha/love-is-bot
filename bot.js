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
  console.error('❌ BOT_TOKEN не задан! Создай .env файл');
  process.exit(1);
}

if (!process.env.GIGACHAT_CREDENTIALS) {
  console.error('❌ GIGACHAT_CREDENTIALS не задан!');
  process.exit(1);
}

// ============================================
// ИНИЦИАЛИЗАЦИЯ
// ============================================
const bot = new Telegraf(BOT_TOKEN);

// Увеличиваем timeout для Telegram API (по умолчанию 30 сек — мало для генерации картинок)
bot.telegram.options.testEnv = false;

const giga = new GigaChat({
  timeout: 600, // 10 минут на генерацию
  model: 'GigaChat',
  httpsAgent: new Agent({ rejectUnauthorized: false }),
});

// Получаем токен при старте
giga.updateToken().then(() => {
  console.log('🔑 GigaChat токен получен');
}).catch((err) => {
  console.warn('⚠️ Токен получится при первом запросе:', err.message);
});

// ============================================
// ПРОМПТ (стиль вкладыша)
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
  ctx.reply(
    '🎴 *Генератор вкладышей из жвачки*\n\n' +
    '_Love is... нажимать на кнопку_\n\n' +
    'Нажми кнопку ниже 👇',
    {
      parse_mode: 'Markdown',
      ...keyboard,
    }
  );
});

// ============================================
// ГЕНЕРАЦИЯ
// ============================================

bot.action('generate', async (ctx) => {
  // СРАЗУ отвечаем Telegram что приняли нажатие (иначе таймаут 30 сек)
  try {
    await ctx.answerCbQuery('Рисую вкладочку...');
  } catch (e) {
    console.warn('Не удалось ответить на callback:', e.message);
  }

  // Редактируем сообщение — показываем процесс
  try {
    await ctx.editMessageText('🎨 Рисую вкладочку...\n\n⏳ Подожди 10-60 секунд');
  } catch (e) {
    console.warn('Не удалось отредактировать сообщение:', e.message);
  }

  try {
    console.log('🎨 Запрос к GigaChat...');
    const startTime = Date.now();

    const resp = await giga.chat({
      messages: [{ role: 'user', content: PROMPT }],
      function_call: 'auto',
    });

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`✅ GigaChat ответил за ${elapsed} сек`);

    const content = resp.choices[0]?.message?.content || '';
    const detectedImage = detectImage(content);

    if (!detectedImage || !detectedImage.uuid) {
      console.log('❌ Картинка не сгенерирована. Ответ:', content);
      await ctx.reply(
        '😔 Не получилось нарисовать... Попробуй ещё раз!',
        keyboard
      );
      return;
    }

    console.log('📥 Скачиваю картинку:', detectedImage.uuid);

    // Скачиваем картинку
    const imageData = await giga.getImage(detectedImage.uuid);

    // Извлекаем текст ситуации из ответа
    const textCaption = content
      .replace(/<img\s+src="[^"]+"\s+fuse="true"\s*\/?>/g, '')
      .trim();

    // Удаляем сообщение "генерирую"
    try { await ctx.deleteMessage(); } catch {}

    console.log('📤 Отправляю картинку в Telegram...');

    // Отправляем картинку + подпись + кнопка
    await ctx.replyWithPhoto(
      { source: Buffer.from(imageData.content, 'binary') },
      {
        caption: textCaption || 'Love is... 🤍',
        ...keyboard,
      }
    );

    console.log('✅ Готово!');
  } catch (error) {
    console.error('❌ Ошибка генерации:', error.message);
    try { await ctx.deleteMessage(); } catch {}
    await ctx.reply(
      '❌ Ошибка... Попробуй ещё раз!',
      keyboard
    );
  }
});

// ============================================
// ЗАПУСК
// ============================================
console.log('🤖 Бот запускается...');
bot.launch();
console.log('✅ Бот запущен!');
console.log('📝 Одна команда: /start, одна кнопка: "Love is..."');

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
