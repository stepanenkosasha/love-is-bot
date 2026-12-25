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

const giga = new GigaChat({
  timeout: 600,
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
// ФИКСИРОВАННЫЙ ПРОМПТ (стиль вкладыша)
// ============================================
const PROMPT = `Нарисуй новый вкладыш из жвачки "Love is..." — точно как оригинальные вкладыши 1990-х годов.

СТРОГИЕ требования к стилю (должно быть 1-в-1 как настоящий вкладыш из жвачки):
- Акварельный рисунок в пастельных нежных тонах
- Два персонажа: парень и девушка (как в оригинальных вкладышах — милые, упрощённые, с большими головами, в характерных позах)
- Вверху вкладыша надпись "Love is..." розовым/красным курсивом
- Ниже — ситуация на русском языке
- Минималистичный светлый фон
- Форма — прямоугольник с мягкими закруглёнными краями, как настоящий вкладыш из жвачки
- Палитра: розовый, голубой, персиковый, нежно-зелёный
- Мягкие акварельные разводы, лёгкие линии
- Атмосфера: нежность, наивность, теплота, как в оригинальных вкладышах 90-х

ПРИДУМАЙ ситуацию сам (всегда новую и неожиданную!):
Ситуации должны быть РАЗНООБРАЗНЫМИ по настроению и тематике:
- Романтичные и нежные
- Бытовые и житейские (про еду, сон, работу, уборку, готовку)
- Смешные и мемные
- Ироничные и саркастичные
- Абсурдные и нелепые
- Грустные и трогательные
- Жизненные и узнаваемые
- Про животных, погоду, технологии, отношения, друзей, семью

Формат ситуации: "Love is... [короткая фраза на русском, 5-10 слов]"

ВАЖНО:
1. В ответе напиши текст ситуации (формат "Love is... [ситуация]")
2. И нарисуй вкладыш с этим текстом на нём
3. Текст на рисунке должен быть чётким и читаемым
4. Каждый раз придумывай НОВУЮ ситуацию — не повторяйся`;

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
  // Показываем "генерирую"
  try {
    await ctx.editMessageText('🎨 Рисую вкладочку... Подожди 10-30 сек ⏳');
  } catch {
    // Если не получилось отредактировать — отправляем новое
    const msg = await ctx.reply('🎨 Рисую вкладочку... Подожди 10-30 сек ⏳');
    ctx.session = { loadingMsgId: msg.message_id };
  }

  try {
    const resp = await giga.chat({
      messages: [{ role: 'user', content: PROMPT }],
      function_call: 'auto',
    });

    const content = resp.choices[0]?.message?.content || '';
    const detectedImage = detectImage(content);

    if (!detectedImage || !detectedImage.uuid) {
      try { await ctx.deleteMessage(); } catch {}
      await ctx.reply(
        '😔 Не получилось нарисовать... Попробуй ещё раз!',
        keyboard
      );
      return;
    }

    // Скачиваем картинку
    const imageData = await giga.getImage(detectedImage.uuid);

    // Извлекаем текст ситуации из ответа (всё что не тег img)
    const textCaption = content
      .replace(/<img\s+src="[^"]+"\s+fuse="true"\s*\/?>/g, '')
      .trim();

    // Удаляем сообщение "генерирую"
    try { await ctx.deleteMessage(); } catch {}

    // Отправляем картинку + подпись + кнопка для следующей генерации
    await ctx.replyWithPhoto(
      { source: Buffer.from(imageData.content, 'binary') },
      {
        caption: textCaption || 'Love is... 🤍',
        ...keyboard,
      }
    );
  } catch (error) {
    console.error('Ошибка генерации:', error);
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
