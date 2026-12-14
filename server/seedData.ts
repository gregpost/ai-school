import type { KnowledgeBase } from '../src/types.ts';

export const INITIAL_KNOWLEDGE_BASE: KnowledgeBase = {
  subjects: [
    { id: 'python', name: 'Python (Взрослый)', tag: 'PY', mode: 'pro', color: 'cyan' },
    { id: 'python-kid', name: 'Python (Ребенок)', tag: 'PYK', mode: 'kid', color: 'amber' },
    { id: 'embedded', name: 'Встраиваемые системы (Взрослый)', tag: 'EMB', mode: 'pro', color: 'emerald' },
    { id: 'embedded-kid', name: 'Встраиваемые системы (Ребенок)', tag: 'EMK', mode: 'kid', color: 'amber' },
    { id: 'linux', name: 'Линукс (Взрослый)', tag: 'LNX', mode: 'pro', color: 'sky' },
    { id: 'linux-kid', name: 'Линукс (Ребенок)', tag: 'LNK', mode: 'kid', color: 'purple' },
  ],
  lessons: [
    // ==================== PYTHON (PRO) ====================
    {
      id: 'lesson-python-async-pro',
      slug: 'python-asyncio-taskgroup',
      title: 'Асинхронный Python: event loop, TaskGroup и защита от блокировок',
      shortTitle: 'Асинхронный Python',
      subject: 'python',
      topic: 'Асинхронный Python asyncio',
      mode: 'pro',
      summary:
        'Кооперативная многозадачность в asyncio, структурированный параллелизм через TaskGroup (Python 3.11+), ограничение нагрузки семафорами и вынос блокирующих вызовов в пул потоков.',
      theorySections: [
        {
          heading: '1. Event loop и почему синхронный код убивает asyncio',
          body: 'Один цикл событий (event loop) переключает корутины только в точках `await`. Любой блокирующий вызов (`time.sleep`, синхронный драйвер БД, тяжёлый парсинг JSON) замораживает все задачи в потоке. Для CPU/legacy-I/O используйте `await asyncio.to_thread(fn, ...)` — это перенесёт работу в ThreadPoolExecutor без блокировки цикла.',
        },
        {
          heading: '2. Structured Concurrency: asyncio.TaskGroup и Semaphore',
          body: 'В отличие от `asyncio.gather()`, блок `async with asyncio.TaskGroup() as tg:` гарантирует отмену оставшихся задач при падении любой из них и поднимает `ExceptionGroup`. Чтобы не положить внешний API сотней одновременных сокетов, оборачивайте запросы в `asyncio.Semaphore(limit)`.',
        },
      ],
      examples: [
        {
          id: 'ex-py-async-poller',
          title: 'Параллельный опрос микросервисов с таймаутами и лимитом соединений',
          filename: 'health_poller.py',
          language: 'python',
          code: `import asyncio
import time

async def check_node(sem: asyncio.Semaphore, host: str) -> tuple[str, bool]:
    async with sem:
        try:
            async with asyncio.timeout(1.5):
                await asyncio.sleep(0.15)  # имитация сетевого I/O
                return host, not host.endswith("dead")
        except TimeoutError:
            return host, False

async def main() -> None:
    nodes = ["api-1", "api-2", "cache-dead", "db-1", "worker-1"]
    sem = asyncio.Semaphore(3)
    results: list[asyncio.Task[tuple[str, bool]]] = []

    started = time.perf_counter()
    async with asyncio.TaskGroup() as tg:
        for node in nodes:
            results.append(tg.create_task(check_node(sem, node)))

    for task in results:
        host, ok = task.result()
        print(f"{host:12s} -> {'UP' if ok else 'DOWN'}")
    print(f"Готово за {time.perf_counter() - started:.2f} с")

asyncio.run(main())`,
          explanation:
            'Semaphore(3) ограничивает число одновременных корутин, а `asyncio.timeout(1.5)` защищает от зависших TCP-соединений.',
        },
        {
          id: 'ex-py-to-thread',
          title: 'Безопасный вызов блокирующей функции из корутины',
          filename: 'blocking_bridge.py',
          language: 'python',
          code: `import asyncio
import hashlib

def heavy_hash(payload: bytes) -> str:
    return hashlib.pbkdf2_hmac("sha256", payload, b"salt", 200_000).hex()

async def process_token(data: bytes) -> str:
    return await asyncio.to_thread(heavy_hash, data)

print(asyncio.run(process_token(b"neuroshell")))`,
          explanation:
            '`asyncio.to_thread` освобождает event loop на время вычислений PBKDF2, позволяя серверу обслуживать другие запросы.',
        },
      ],
      cheatSheet: [
        { cmd: 'async with asyncio.TaskGroup() as tg:', desc: 'Безопасный запуск группы конкурентных задач' },
        { cmd: 'async with asyncio.timeout(2.0):', desc: 'Отмена корутины по таймауту (Python 3.11+)' },
        { cmd: 'await asyncio.to_thread(fn, arg)', desc: 'Запуск блокирующей функции в отдельном потоке' },
        { cmd: 'asyncio.Semaphore(10)', desc: 'Ограничение параллелизма до 10 одновременных операций' },
      ],
      createdAt: '2026-12-10T09:00:00.000Z',
    },
    {
      id: 'lesson-python-generators-pro',
      slug: 'python-generators-context-managers',
      title: 'Генераторы, ленивые пайплайны и contextmanager в Python',
      shortTitle: 'Генераторы Python',
      subject: 'python',
      topic: 'Генераторы и менеджеры контекста Python',
      mode: 'pro',
      summary:
        'Потоковая обработка файлов любого размера за O(1) по памяти через yield, композиция генераторов и написание собственных менеджеров ресурсов.',
      theorySections: [
        {
          heading: '1. Ленивые вычисления через yield',
          body: 'Функция с `yield` возвращает объект-генератор, который вычисляет следующий элемент только при вызове `next()`. Цепочка из 3–4 генераторов (`open -> filter -> parse -> take`) читает 20 ГБ логов, занимая несколько килобайт RAM.',
        },
        {
          heading: '2. Декоратор @contextmanager',
          body: 'Вместо громоздких классов с `__enter__`/`__exit__` достаточно обернуть функцию с одним `yield` декоратором `contextlib.contextmanager`. Блок `finally:` гарантированно освободит сокет или временный файл даже при исключении.',
        },
      ],
      examples: [
        {
          id: 'ex-py-gen-pipeline',
          title: 'Ленивый конвейер фильтрации логов без загрузки файла в память',
          filename: 'stream_logs.py',
          language: 'python',
          code: `from contextlib import contextmanager
import time

@contextmanager
def measure(label: str):
    t0 = time.perf_counter()
    try:
        yield
    finally:
        print(f"[{label}] {(time.perf_counter() - t0) * 1000:.2f} ms")

def parse_errors(lines):
    for line in lines:
        if "ERROR" in line:
            yield line.strip()

sample = ["INFO ok", "ERROR disk full", "INFO ping", "ERROR timeout"]
with measure("log-scan"):
    for err in parse_errors(sample):
        print("->", err)`,
          explanation:
            'Контекстный менеджер `measure` замеряет время работы всего блока `with`, а генератор `parse_errors` отдаёт строки по одной.',
        },
      ],
      cheatSheet: [
        { cmd: 'yield item', desc: 'Лениво вернуть элемент из генератора и сохранить состояние стека' },
        { cmd: 'yield from sub_gen', desc: 'Делегировать итерацию вложенному генератору' },
        { cmd: '@contextmanager', desc: 'Создать менеджер контекста из функции-генератора' },
        { cmd: 'itertools.islice(gen, 10)', desc: 'Взять первые 10 элементов из бесконечного или потокового генератора' },
      ],
      createdAt: '2026-12-10T09:15:00.000Z',
    },
    // ==================== PYTHON (KID) ====================
    {
      id: 'lesson-python-loops-kid',
      slug: 'python-loops-for-beginners',
      title: 'Циклы в Python: как научить компьютер повторять команды',
      shortTitle: 'Циклы Python',
      subject: 'python-kid',
      topic: 'Циклы и списки в Python',
      mode: 'kid',
      summary:
        'Простыми словами о том, как цикл for помогает роботу делать повторяющиеся дела за секунду вместо сотен одинаковых строк.',
      theorySections: [
        {
          heading: '1. Что такое цикл?',
          body: 'Представь, что ты собираешь рюкзак и кладёшь туда 5 учебников. Вместо того чтобы повторять «положи книгу» 5 раз подряд, проще сказать: «Повтори 5 раз: положи книгу в рюкзак». В Python это и есть цикл `for`!',
        },
        {
          heading: '2. Волшебная команда range()',
          body: 'Команда `range(1, 6)` создаёт счётчик от 1 до 5 (число 6 не включается — мы останавливаемся прямо перед ним). Переменная на каждом шаге берёт следующее число.',
        },
      ],
      examples: [
        {
          id: 'ex-kid-rocket',
          title: 'Обратный отсчёт перед запуском ракеты',
          filename: 'rocket_launch.py',
          language: 'python',
          code: `for sec in range(5, 0, -1):
    print(f"До старта: {sec}...")

print("Поехали! Ракета полетела в космос!")`,
          explanation:
            'Шаг `-1` заставляет счётчик идти назад: 5, 4, 3, 2, 1, а после цикла печатается команда старта.',
        },
        {
          id: 'ex-kid-inventory',
          title: 'Рюкзак путешественника (список предметов)',
          filename: 'backpack.py',
          language: 'python',
          code: `backpack = ["фонарик", "компас", "яблоко", "карта"]

for item in backpack:
    print("В рюкзаке лежит:", item)`,
          explanation:
            'Цикл `for` по очереди достаёт каждый предмет из списка `backpack` и выводит его в консоль.',
        },
      ],
      cheatSheet: [
        { cmd: 'for i in range(5):', desc: 'Повторить блок кода 5 раз (i будет 0, 1, 2, 3, 4)' },
        { cmd: 'print("Привет!")', desc: 'Вывести текст на экран консоли' },
        { cmd: 'len(spisok)', desc: 'Узнать, сколько элементов лежит в списке' },
      ],
      createdAt: '2026-12-10T10:15:00.000Z',
    },
    {
      id: 'lesson-python-conditions-kid',
      slug: 'python-if-else-quest',
      title: 'Условия if, elif, else в Python: создаём мини-игру с выбором',
      shortTitle: 'Условия Python',
      subject: 'python-kid',
      topic: 'Условия if / else для игры',
      mode: 'kid',
      summary:
        'Как научить программу принимать решения: проверяем пароли, очки игрока и наличие ключей в рюкзаке.',
      theorySections: [
        {
          heading: '1. Развилка дорог: если (if) и иначе (else)',
          body: 'В жизни мы постоянно выбираем: «ЕСЛИ идёт дождь — берём зонт, ИНАЧЕ — идём в кепке». В Python слово «ЕСЛИ» пишется как `if`, «ИНАЧЕ ЕСЛИ» — `elif`, а «ИНАЧЕ» — `else`.',
        },
        {
          heading: '2. Проверка двойным равно == и оператор in',
          body: 'Одно равно `=` кладёт значение в коробку-переменную (`hp = 100`), а два равно `==` спрашивают: «Они одинаковые?». Слово `in` проверяет, есть ли предмет внутри списка.',
        },
      ],
      examples: [
        {
          id: 'ex-kid-quest-door',
          title: 'Загадка секретной двери в игре',
          filename: 'secret_door.py',
          language: 'python',
          code: `inventory = ["факел", "золотой ключ"]
energy = 10

if "золотой ключ" in inventory and energy >= 5:
    print("Щёлк! Секретная дверь открылась!")
elif energy < 5:
    print("Ты устал, нужно отдохнуть.")
else:
    print("Нужен золотой ключ!")`,
          explanation:
            'Команда `and` требует, чтобы оба условия были правдой одновременно.',
        },
      ],
      cheatSheet: [
        { cmd: 'if a == b:', desc: 'Проверить, равны ли значения a и b' },
        { cmd: 'elif x > 10:', desc: 'Дополнительная проверка, если первое условие не подошло' },
        { cmd: '"ключ" in bag', desc: 'Проверить, есть ли предмет в списке bag' },
      ],
      createdAt: '2026-12-10T10:30:00.000Z',
    },

    // ==================== EMBEDDED SYSTEMS (PRO) ====================
    {
      id: 'lesson-embedded-isr-pro',
      slug: 'embedded-c-isr-volatile-rtos',
      title: 'Встраиваемые системы: прерывания ISR, volatile и FreeRTOS очереди',
      shortTitle: 'Прерывания и RTOS',
      subject: 'embedded',
      topic: 'Прерывания ISR, volatile и FreeRTOS на C',
      mode: 'pro',
      summary:
        'Работа с memory-mapped регистрами MCU на C, роль volatile при оптимизации -O2, lock-free кольцевые буферы в ISR и пробуждение задач FreeRTOS.',
      theorySections: [
        {
          heading: '1. Зачем нужен volatile для регистров и флагов ISR',
          body: 'Компилятор с `-O2` кэширует чтение обычной переменной в регистре CPU и может превратить `while (!irq_flag);` в бесконечный цикл. Квалификатор `volatile` запрещает переупорядочивание и кэширование обращений к этому адресу — обязательно для MMIO (`*(volatile uint32_t *)0x40020014`) и флагов из прерываний.',
        },
        {
          heading: '2. Быстрые прерывания и передача данных в задачу RTOS',
          body: 'Внутри ISR нельзя вызывать `printf`, `malloc` или блокирующие API. Записывайте байт в lock-free SPSC ring buffer или отправляйте событие через `xQueueSendFromISR(q, &byte, &xHigherPriorityTaskWoken)` с последующим `portYIELD_FROM_ISR(...)`.',
        },
      ],
      examples: [
        {
          id: 'ex-emb-ringbuf',
          title: 'Побитовая работа с GPIO и SPSC кольцевой буфер для UART ISR',
          filename: 'uart_isr_ring.c',
          language: 'c',
          code: `#include <stdint.h>
#include <stdbool.h>

#define GPIOA_ODR   (*(volatile uint32_t *)0x40020014U)
#define RX_BUF_SIZE 64U

static volatile uint8_t rx_buf[RX_BUF_SIZE];
static volatile uint32_t rx_head = 0;
static volatile uint32_t rx_tail = 0;

void led_toggle(uint32_t pin) {
    GPIOA_ODR ^= (1U << pin);
}

void UART1_IRQHandler(uint8_t byte) {
    uint32_t next = (rx_head + 1U) & (RX_BUF_SIZE - 1U);
    if (next != rx_tail) {
        rx_buf[rx_head] = byte;
        rx_head = next;
    }
}

bool uart_pop(uint8_t *out) {
    if (rx_tail == rx_head) return false;
    *out = rx_buf[rx_tail];
    rx_tail = (rx_tail + 1U) & (RX_BUF_SIZE - 1U);
    return true;
}`,
          explanation:
            'Размер буфера выбран степенью двойки (64), поэтому деление по модулю заменено одной быстрой битовой операцией `& (RX_BUF_SIZE - 1U)`.',
        },
      ],
      cheatSheet: [
        { cmd: 'REG |= (1U << bit)', desc: 'Установить бит регистра в 1, не затронув остальные' },
        { cmd: 'REG &= ~(1U << bit)', desc: 'Сбросить конкретный бит регистра в 0' },
        { cmd: 'REG ^= (1U << bit)', desc: 'Инвертировать (переключить) состояние бита' },
        { cmd: 'arm-none-eabi-size fw.elf', desc: 'Проверить размеры секций .text, .data и .bss в прошивке' },
      ],
      createdAt: '2026-12-10T11:00:00.000Z',
    },
    {
      id: 'lesson-embedded-buses-pro',
      slug: 'embedded-i2c-spi-uart-linux',
      title: 'Шины I2C, SPI и UART: протоколы, CRC и работа из Embedded Linux',
      shortTitle: 'Шины I2C/SPI/UART',
      subject: 'embedded',
      topic: 'Шины I2C, SPI и UART в Embedded Linux',
      mode: 'pro',
      summary:
        'Аппаратные отличия I2C, SPI и UART, диагностика шины в Linux через i2c-tools и написание userspace-драйвера датчика на C через /dev/i2c-*.',
      theorySections: [
        {
          heading: '1. Сравнение интерфейсов на плате',
          body: 'I2C — 2 провода (`SDA`/`SCL`) с открытым стоком и подтяжками к питанию, адресация 7/10 бит, до ~400 кГц / 1 МГц. SPI — 4 провода (`MOSI`, `MISO`, `SCK`, `CS`), полный дуплекс на десятках МГц без ACK. UART — асинхронный канал (`TX`/`RX`), чувствительный к точности кварца (>2% дрейфа даёт framing errors).',
        },
        {
          heading: '2. Userspace I2C в Embedded Linux',
          body: 'Через ядро (`i2c-dev`) программа открывает `/dev/i2c-1`, задаёт адрес ведомого устройства `ioctl(fd, I2C_SLAVE, addr)` и обменивается кадрами обычными `write()` / `read()` или `I2C_RDWR` для combined transactions (repeated start).',
        },
      ],
      examples: [
        {
          id: 'ex-emb-i2c-linux',
          title: 'Чтение ID регистра датчика BME280 через /dev/i2c-1 на C',
          filename: 'read_bme280.c',
          language: 'c',
          code: `#include <fcntl.h>
#include <linux/i2c-dev.h>
#include <stdint.h>
#include <stdio.h>
#include <sys/ioctl.h>
#include <unistd.h>

int main(void) {
    int fd = open("/dev/i2c-1", O_RDWR);
    if (fd < 0) return 1;

    if (ioctl(fd, I2C_SLAVE, 0x76) < 0) {
        close(fd);
        return 1;
    }

    uint8_t reg = 0xD0; // CHIP_ID
    uint8_t chip_id = 0;
    write(fd, &reg, 1);
    read(fd, &chip_id, 1);
    printf("BME280 Chip ID: 0x%02X\\n", chip_id);

    close(fd);
    return 0;
}`,
          explanation:
            'Перед чтением значения регистра 0xD0 мы записываем на шину его 1-байтовый адрес, затем читаем ответ датчика (у BME280 это 0x60).',
        },
      ],
      cheatSheet: [
        { cmd: 'i2cdetect -y 1', desc: 'Просканировать адреса всех устройств на шине I2C-1' },
        { cmd: 'i2cget -y 1 0x76 0xD0', desc: 'Прочитать один байт из регистра 0xD0 устройства 0x76' },
        { cmd: 'stty -F /dev/ttyUSB0 115200 raw', desc: 'Настроить UART-порт в сырой режим 115200 бод' },
        { cmd: 'dmesg | grep -iE "spi|i2c|tty"', desc: 'Проверить сообщения ядра о шинах и портах' },
      ],
      createdAt: '2026-12-10T11:20:00.000Z',
    },
    // ==================== EMBEDDED SYSTEMS (KID) ====================
    {
      id: 'lesson-embedded-gpio-kid',
      slug: 'embedded-gpio-led-button-kid',
      title: 'Встраиваемые системы: как микроконтроллер мигает лампочкой через GPIO',
      shortTitle: 'Светодиод и GPIO',
      subject: 'embedded-kid',
      topic: 'GPIO пины, светодиод и кнопка на MicroPython',
      mode: 'kid',
      summary:
        'Знакомство с микроконтроллерами (ESP32 / Raspberry Pi Pico): что такое ножки GPIO, логические 1 и 0 и как управлять светодиодом и кнопкой.',
      theorySections: [
        {
          heading: '1. Что такое микроконтроллер и ножки GPIO?',
          body: 'Микроконтроллер — это крошечный компьютер на одной микросхеме, который живёт внутри роботов, умных часов и пультов. У него есть железные ножки — GPIO. Программа может подать на ножку напряжение (`1` — лампочка горит) или выключить его (`0` — лампочка гаснет).',
        },
        {
          heading: '2. Вход (кнопка) и выход (светодиод)',
          body: 'Ножка может работать на ВЫХОД (`Pin.OUT`), чтобы включать светодиод или мотор, или на ВХОД (`Pin.IN`), чтобы проверять, нажал ли человек кнопку.',
        },
      ],
      examples: [
        {
          id: 'ex-emb-kid-blink',
          title: 'Мигающий маячок на MicroPython (ESP32 / Pico)',
          filename: 'blink_beacon.py',
          language: 'python',
          code: `from machine import Pin
import time

led = Pin(25, Pin.OUT)

for step in range(5):
    led.value(1)
    print("Маячок: ВКЛ")
    time.sleep(0.5)
    led.value(0)
    print("Маячок: ВЫКЛ")
    time.sleep(0.5)`,
          explanation:
            '`led.value(1)` подаёт сигнал на ножку 25, а `time.sleep(0.5)` ждёт полсекунды, чтобы глаз успел увидеть вспышку.',
        },
      ],
      cheatSheet: [
        { cmd: 'Pin(25, Pin.OUT)', desc: 'Настроить пин 25 как выход (для лампочки)' },
        { cmd: 'Pin(14, Pin.IN, Pin.PULL_UP)', desc: 'Настроить пин 14 как вход для кнопки' },
        { cmd: 'led.value(1)', desc: 'Включить напряжение на выходе' },
      ],
      createdAt: '2026-12-10T11:40:00.000Z',
    },
    {
      id: 'lesson-embedded-sensors-kid',
      slug: 'embedded-smart-greenhouse-kid',
      title: 'Датчики и умная теплица: читаем температуру в микроконтроллере',
      shortTitle: 'Датчики MicroPython',
      subject: 'embedded-kid',
      topic: 'Датчики температуры и управление вентилятором',
      mode: 'kid',
      summary:
        'Учимся соединять показания датчика с действием: если в теплице стало жарко — микроконтроллер сам включает вентилятор.',
      theorySections: [
        {
          heading: '1. Как компьютер чувствует мир вокруг?',
          body: 'Датчики — это «глаза и уши» электроники. Термометр превращает тепло в число (например, `29` градусов), а программа решает, пора ли включить охлаждение.',
        },
      ],
      examples: [
        {
          id: 'ex-emb-kid-greenhouse',
          title: 'Автоматический вентилятор для теплицы',
          filename: 'greenhouse.py',
          language: 'python',
          code: `def check_climate(temp_c: int) -> str:
    if temp_c >= 28:
        return "Вентилятор: ВКЛ (жарко!)"
    elif temp_c <= 16:
        return "Обогрев: ВКЛ (прохладно)"
    else:
        return "Климат в норме"

for t in [15, 22, 30]:
    print(f"{t}°C -> {check_climate(t)}")`,
          explanation:
            'Программа проверяет температуру и выбирает нужную команду для реле вентилятора или обогревателя.',
        },
      ],
      cheatSheet: [
        { cmd: 'adc.read_u16()', desc: 'Считать число от 0 до 65535 с аналогового датчика' },
        { cmd: 'if temp >= 28:', desc: 'Принять решение при превышении порога' },
      ],
      createdAt: '2026-12-10T11:55:00.000Z',
    },

    // ==================== LINUX (PRO) ====================
    {
      id: 'lesson-bash-pipes-pro',
      slug: 'bash-pipes-awk-sed',
      title: 'Конвейеры Linux: awk, sed и потоковая обработка логов',
      shortTitle: 'Конвейеры awk/sed',
      subject: 'linux',
      topic: 'Bash и обработка потоков в Linux',
      mode: 'pro',
      summary:
        'Глубокий разбор конвейеров (pipes), перенаправления файловых дескрипторов и однострочников awk/sed для анализа логов без лишних аллокаций.',
      theorySections: [
        {
          heading: '1. Файловые дескрипторы и zero-copy конвейеры',
          body: 'Оператор `|` связывает stdout (fd 1) левого процесса со stdin (fd 0) правого через буфер ядра (`pipefs`, обычно 64 КБ). Для разделения ошибок используйте `2>&1` или `2>err.log`. Чтобы не буферизовать построчный вывод в длинных конвейерах, применяйте `stdbuf -oL`.',
        },
        {
          heading: '2. Обработка полей через awk и потоковое редактирование sed',
          body: '`awk` автоматически бьёт каждую строку на поля `$1..$NF` и отлично подходит для агрегации по колонкам и ассоциативных массивов. `sed` работает как потоковый редактор на регулярных выражениях — идеален для фильтрации диапазонов и замен на лету.',
        },
      ],
      examples: [
        {
          id: 'ex-bash-log-analyzer',
          title: 'Анализатор топ-IP и 5xx ошибок из access.log',
          filename: 'analyze_nginx.sh',
          language: 'bash',
          code: `#!/usr/bin/env bash
set -euo pipefail

LOG_FILE="\${1:-/var/log/nginx/access.log}"

awk '$9 >= 500 {
  count[$1]++
  total++
}
END {
  printf "Всего 5xx ошибок: %d\\n", total
  for (ip in count) {
    printf "%6d  %s\\n", count[ip], ip
  }
}' "$LOG_FILE" | sort -rn | head -n 10`,
          explanation:
            'Один проход `awk` без промежуточных `grep` и `cut` считает все 5xx статусы по IP-адресам и передает итоговую таблицу в `sort -rn`.',
        },
        {
          id: 'ex-sed-config-patch',
          title: 'Безопасная замена параметров в systemd/ini конфиге',
          filename: 'patch_conf.sh',
          language: 'bash',
          code: `sed -E -i.bak 's/^(MaxClients)[[:space:]]*=[[:space:]]*[0-9]+/\\1 = 256/' /etc/app/server.conf`,
          explanation:
            'Флаг `-i.bak` создает резервную копию перед патчем, а `-E` включает расширенные регулярные выражения без лишнего экранирования групп.',
        },
      ],
      cheatSheet: [
        { cmd: 'set -euo pipefail', desc: 'Строгий режим скрипта: выход при ошибке и падении любой части пайпа' },
        { cmd: 'awk -F: \'{print $1, $NF}\'', desc: 'Вывод первого и последнего поля с разделителем `:`' },
        { cmd: 'sed -n \'10,25p\' file.log', desc: 'Печать только строк с 10 по 25' },
        { cmd: 'tee -a build.log', desc: 'Дублирование вывода одновременно в терминал и файл' },
      ],
      createdAt: '2026-12-10T10:00:00.000Z',
    },
    {
      id: 'lesson-linux-systemd-pro',
      slug: 'linux-systemd-cgroups-journalctl',
      title: 'Сервисы systemd, лимиты cgroups v2 и диагностика через journalctl',
      shortTitle: 'Сервисы systemd',
      subject: 'linux',
      topic: 'systemd сервисы и journalctl',
      mode: 'pro',
      summary:
        'Создание отказоустойчивых unit-файлов systemd с изоляцией файловой системы, лимитами памяти cgroups и быстрым разбором сбоев в journald.',
      theorySections: [
        {
          heading: '1. Изоляция и перезапуск unit-сервисов',
          body: 'Боевой сервис должен ограничивать права (`NoNewPrivileges=yes`, `ProtectSystem=strict`), иметь `Restart=on-failure` и `RestartSec=3`, а также жёсткий потолок памяти `MemoryMax=512M` через cgroups v2, чтобы утечка памяти не вызвала OOM-kill соседних служб.',
        },
        {
          heading: '2. Индексированные логи journalctl',
          body: 'В отличие от текстовых логов, journald хранит структурированные поля (`_PID`, `UNIT`, `PRIORITY`). Это позволяет фильтровать ошибки конкретного сервиса за последние 15 минут одной командой без грепа гигабайтов текста.',
        },
      ],
      examples: [
        {
          id: 'ex-linux-unit',
          title: 'Защищённый production unit-файл для воркера',
          filename: 'api-worker.service',
          language: 'ini',
          code: `[Unit]
Description=Background Queue Worker
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=appuser
WorkingDirectory=/opt/worker
ExecStart=/opt/worker/bin/worker --concurrency 4
Restart=on-failure
RestartSec=3
MemoryMax=512M
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/worker

[Install]
WantedBy=multi-user.target`,
          explanation:
            'Директива `ProtectSystem=strict` монтирует всю ОС в read-only для процесса, разрешая запись только в `/var/lib/worker`.',
        },
      ],
      cheatSheet: [
        { cmd: 'sudo systemctl daemon-reload', desc: 'Перечитать изменённые unit-файлы с диска' },
        { cmd: 'journalctl -u api-worker -f -p err', desc: 'Смотреть только ошибки сервиса в реальном времени' },
        { cmd: 'systemd-analyze security api-worker', desc: 'Аудит защищённости настроек изоляции сервиса' },
        { cmd: 'systemd-cgtop', desc: 'Мониторинг CPU/RAM по cgroups в реальном времени' },
      ],
      createdAt: '2026-12-10T12:00:00.000Z',
    },
    {
      id: 'lesson-linux-net-pro',
      slug: 'linux-netns-iptables-diagnostics',
      title: 'Сети Linux: namespaces (netns), маршрутизация, ss и tcpdump',
      shortTitle: 'Сети и iptables',
      subject: 'linux',
      topic: 'Docker сети и iptables',
      mode: 'pro',
      summary:
        'Как устроена изоляция сетей контейнеров под капотом через network namespaces и veth-пары, и как быстро диагностировать потерю пакетов.',
      theorySections: [
        {
          heading: '1. Сетевые пространства имён (netns)',
          body: 'Каждый контейнер Docker или Kubernetes Pod имеет собственный `network namespace` со своей таблицей маршрутов, сокетами и правилами фаервола. Соединение с хостом идёт через виртуальный патч-корд `veth` (один конец в контейнере, второй в Linux bridge `docker0`).',
        },
        {
          heading: '2. Быстрый триаж сети без GUI',
          body: 'Для диагностики сокетов `ss -tulpn` быстрее и точнее устаревшего `netstat`. Проверяйте выбор маршрута через `ip route get <IP>`, а фактическое прохождение SYN/ACK — фильтром `tcpdump -nn -i any port <N>`.',
        },
      ],
      examples: [
        {
          id: 'ex-linux-veth',
          title: 'Создание изолированной мини-сети через ip netns и veth',
          filename: 'lab_netns.sh',
          language: 'bash',
          code: `#!/usr/bin/env bash
set -euo pipefail

ip netns add sandbox
ip link add veth-host type veth peer name veth-box
ip link set veth-box netns sandbox

ip addr add 10.200.1.1/24 dev veth-host
ip link set veth-host up

ip netns exec sandbox ip addr add 10.200.1.2/24 dev veth-box
ip netns exec sandbox ip link set lo up
ip netns exec sandbox ip link set veth-box up
ip netns exec sandbox ping -c 2 10.200.1.1`,
          explanation:
            'Этот скрипт вручную воспроизводит базовый механизм контейнеризации сети в ядре Linux за 10 строк.',
        },
      ],
      cheatSheet: [
        { cmd: 'ss -tulpn', desc: 'Показать все слушающие TCP/UDP сокеты и их PID' },
        { cmd: 'ip route get 1.1.1.1', desc: 'Узнать точный интерфейс и шлюз до адреса' },
        { cmd: 'tcpdump -nn -i any port 5432', desc: 'Перехват пакетов PostgreSQL без DNS-резолвинга' },
        { cmd: 'iptables -t nat -L -n -v', desc: 'Проверить NAT-правила и счётчики пакетов' },
      ],
      createdAt: '2026-12-10T12:20:00.000Z',
    },
    // ==================== LINUX (KID) ====================
    {
      id: 'lesson-linux-nav-kid',
      slug: 'linux-cli-navigation-kid',
      title: 'Первые команды Linux: путешествие по папкам без мышки (pwd, ls, cd)',
      shortTitle: 'Команды ls и cd',
      subject: 'linux-kid',
      topic: 'Первые команды Linux: ls и cd',
      mode: 'kid',
      summary:
        'Учимся ориентироваться в консоли Linux как хакеры в кино: узнаём своё местоположение, открываем папки, создаём файлы и читаем заметки.',
      theorySections: [
        {
          heading: '1. Дерево папок и три главные команды',
          body: 'В консоли нет картинок папок, поэтому нужно спрашивать систему словами: `pwd` — «где я сейчас?», `ls` — «что лежит в этой папке?», `cd имя` — «войди внутрь папки». Чтобы подняться на шаг назад (в родительскую папку), набери `cd ..`.',
        },
        {
          heading: '2. Создание и чтение файлов',
          body: 'Команда `mkdir base` создаёт новую папку `base`, а `cat note.txt` мгновенно печатает содержимое текстового файла прямо в консоль.',
        },
      ],
      examples: [
        {
          id: 'ex-kid-linux-base',
          title: 'Создаём секретную папку и читаем записку в терминале',
          filename: 'secret_base.sh',
          language: 'bash',
          code: `mkdir -p ~/secret_base
cd ~/secret_base
echo "Пароль от штаба: 42" > note.txt
pwd
ls -la
cat note.txt`,
          explanation:
            'Сначала мы создали папку `secret_base`, зашли в неё командой `cd`, записали текст в `note.txt` и вывели его на экран через `cat`.',
        },
      ],
      cheatSheet: [
        { cmd: 'pwd', desc: 'Показать полный путь к текущей папке' },
        { cmd: 'ls -la', desc: 'Показать все файлы, даже скрытые (с точкой)' },
        { cmd: 'cd ..', desc: 'Вернуться на один уровень вверх' },
        { cmd: 'cat file.txt', desc: 'Показать текст внутри файла' },
      ],
      createdAt: '2026-12-10T12:40:00.000Z',
    },
    {
      id: 'lesson-linux-scripts-kid',
      slug: 'linux-chmod-bash-script-kid',
      title: 'Свой первый скрипт в Linux: команда chmod +x и приветствие',
      shortTitle: 'Права и скрипты',
      subject: 'linux-kid',
      topic: 'Скрипты bash и права chmod +x',
      mode: 'kid',
      summary:
        'Как превратить обычный текстовый файл в настоящую программу-команду Linux, которая здоровается с пользователем и показывает время.',
      theorySections: [
        {
          heading: '1. Почему скрипт сначала не запускается?',
          body: 'Linux бережёт компьютер от случайных вирусов: новый файл нельзя запустить как программу, пока ты не разрешишь это командой `chmod +x имя_файла`. Плюс `+x` означает «разрешить выполнение» (eXecute).',
        },
      ],
      examples: [
        {
          id: 'ex-kid-greeter',
          title: 'Дружелюбный скрипт-помощник',
          filename: 'hello.sh',
          language: 'bash',
          code: `#!/usr/bin/env bash
echo "Привет, $USER!"
echo "Сегодня отличная погода в Linux: $(date +%H:%M)"`,
          explanation:
            'Первая строка `#!/usr/bin/env bash` подсказывает Linux, что файл нужно выполнять с помощью командной оболочки Bash.',
        },
      ],
      cheatSheet: [
        { cmd: 'chmod +x script.sh', desc: 'Сделать файл исполняемой программой' },
        { cmd: './script.sh', desc: 'Запустить свой скрипт из текущей папки' },
        { cmd: 'echo "Текст"', desc: 'Напечатать сообщение в консоль' },
      ],
      createdAt: '2026-12-10T12:55:00.000Z',
    },
  ],
  tasks: [
    // ==================== PYTHON TASKS ====================
    {
      id: 'task-py-sem-pro',
      lessonId: 'lesson-python-async-pro',
      subject: 'python',
      topic: 'Асинхронный Python asyncio',
      title: 'Ограничить число одновременных задач в asyncio через Semaphore',
      shortTitle: 'Семафор asyncio',
      mode: 'pro',
      taskType: 'fill_code',
      language: 'python',
      prompt:
        'Допишите пропущенную строку на месте `___TODO___`, чтобы корутина захватывала и автоматически освобождала переданный семафор `sem` с помощью асинхронного контекстного менеджера.',
      codeSnippet: `async def fetch_url(sem: asyncio.Semaphore, url: str) -> int:
    ___TODO___
        await asyncio.sleep(0.1)
        return 200`,
      starterInput: '',
      difficulty: 'middle',
      referenceHint: 'async with sem:',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T09:10:00.000Z',
    },
    {
      id: 'task-py-gen-output-pro',
      lessonId: 'lesson-python-generators-pro',
      subject: 'python',
      topic: 'Генераторы и менеджеры контекста Python',
      title: 'Угадать вывод генератора с filter и itertools.islice',
      shortTitle: 'Вывод генератора',
      mode: 'pro',
      taskType: 'predict_output',
      language: 'python',
      prompt:
        'Определите, что именно выведет в консоль этот фрагмент на Python (учитывайте ленивость генератора).',
      codeSnippet: `from itertools import islice

def nums():
    for i in range(1, 10):
        yield i * 2

res = list(islice((x for x in nums() if x > 4), 3))
print(res)`,
      starterInput: '',
      difficulty: 'middle',
      referenceHint: '[6, 8, 10]',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T09:25:00.000Z',
    },
    {
      id: 'task-python-output-kid',
      lessonId: 'lesson-python-loops-kid',
      subject: 'python-kid',
      topic: 'Циклы и списки в Python',
      title: 'Угадай, что напечатает робот-счётчик в цикле for',
      shortTitle: 'Робот-счётчик',
      mode: 'kid',
      taskType: 'predict_output',
      language: 'python',
      prompt:
        'Посмотри внимательно на этот код на Python и напиши, какие строки появятся на экране консоли по порядку.',
      codeSnippet: `coins = 0
for day in range(1, 4):
    coins = coins + 2
    print("День", day, "-> монет:", coins)`,
      starterInput: '',
      difficulty: 'easy',
      referenceHint: 'День 1 -> монет: 2\nДень 2 -> монет: 4\nДень 3 -> монет: 6',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T10:20:00.000Z',
    },
    {
      id: 'task-py-door-fill-kid',
      lessonId: 'lesson-python-conditions-kid',
      subject: 'python-kid',
      topic: 'Условия if / else для игры',
      title: 'Допиши условие if для проверки ключа в рюкзаке',
      shortTitle: 'Условие двери',
      mode: 'kid',
      taskType: 'fill_code',
      language: 'python',
      prompt:
        'Замени `___TODO___` на правильное условие Python, чтобы проверить, есть ли строка `"ключ"` внутри списка `bag`.',
      codeSnippet: `bag = ["фонарик", "ключ"]
if ___TODO___:
    print("Дверь открыта!")`,
      starterInput: '',
      difficulty: 'easy',
      referenceHint: '"ключ" in bag',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T10:35:00.000Z',
    },

    // ==================== EMBEDDED TASKS ====================
    {
      id: 'task-emb-gpio-fill-pro',
      lessonId: 'lesson-embedded-isr-pro',
      subject: 'embedded',
      topic: 'Прерывания ISR, volatile и FreeRTOS на C',
      title: 'Установить 5-й бит регистра GPIO_ODR без затирания остальных битов',
      shortTitle: 'Битовая маска GPIO',
      mode: 'pro',
      taskType: 'fill_code',
      language: 'c',
      prompt:
        'Допишите битовую операцию вместо `___TODO___`, чтобы выставить бит №5 регистра `GPIOA_ODR` в 1, сохранив состояние остальных пинов порта.',
      codeSnippet: `void set_pin5_high(volatile uint32_t *GPIOA_ODR) {
    *GPIOA_ODR ___TODO___;
}`,
      starterInput: '',
      difficulty: 'middle',
      referenceHint: '|= (1U << 5)',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T11:10:00.000Z',
    },
    {
      id: 'task-emb-bits-out-pro',
      lessonId: 'lesson-embedded-isr-pro',
      subject: 'embedded',
      topic: 'Прерывания ISR, volatile и FreeRTOS на C',
      title: 'Вычислить итоговое значение 8-битного регистра после побитовых масок',
      shortTitle: 'Маски регистров C',
      mode: 'pro',
      taskType: 'predict_output',
      language: 'c',
      prompt:
        'Напишите точный вывод `printf` в шестнадцатеричном формате после применения двух битовых операций к регистру `ctrl`.',
      codeSnippet: `uint8_t ctrl = 0x3A; // 0011 1010
ctrl |= (1U << 2);
ctrl &= ~(1U << 4);
printf("0x%02X\\n", ctrl);`,
      starterInput: '',
      difficulty: 'middle',
      referenceHint: '0x2E',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T11:30:00.000Z',
    },
    {
      id: 'task-emb-blink-kid',
      lessonId: 'lesson-embedded-gpio-kid',
      subject: 'embedded-kid',
      topic: 'GPIO пины, светодиод и кнопка на MicroPython',
      title: 'Допиши включение светодиода на пине 25 в MicroPython',
      shortTitle: 'Мигание LED',
      mode: 'kid',
      taskType: 'fill_code',
      language: 'python',
      prompt:
        'Впиши в `___TODO___` команду для `led`, чтобы подать единицу (включить светодиод), а через полсекунды он погаснет.',
      codeSnippet: `from machine import Pin
import time

led = Pin(25, Pin.OUT)
___TODO___
time.sleep(0.5)
led.value(0)`,
      starterInput: '',
      difficulty: 'easy',
      referenceHint: 'led.value(1)',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T11:45:00.000Z',
    },
    {
      id: 'task-emb-climate-kid',
      lessonId: 'lesson-embedded-sensors-kid',
      subject: 'embedded-kid',
      topic: 'Датчики температуры и управление вентилятором',
      title: 'Угадай, что напечатает контроллер умной теплицы',
      shortTitle: 'Умная теплица',
      mode: 'kid',
      taskType: 'predict_output',
      language: 'python',
      prompt:
        'Датчик передал температуру 29 градусов. Что выведет эта программа на экран?',
      codeSnippet: `temp = 29
if temp >= 28:
    print("ВЕНТИЛЯТОР: ВКЛ")
else:
    print("НОРМА")`,
      starterInput: '',
      difficulty: 'easy',
      referenceHint: 'ВЕНТИЛЯТОР: ВКЛ',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T11:58:00.000Z',
    },

    // ==================== LINUX TASKS ====================
    {
      id: 'task-bash-fill-pro',
      lessonId: 'lesson-bash-pipes-pro',
      subject: 'linux',
      topic: 'Bash и обработка потоков в Linux',
      title: 'Дописать пайплайн подсчёта уникальных User-Agent в логах',
      shortTitle: 'Пайплайн User-Agent',
      mode: 'pro',
      taskType: 'fill_code',
      language: 'bash',
      prompt:
        'Допишите недостающую часть конвейера в месте `___TODO___`, чтобы отсортировать строки, посчитать количество вхождений каждого User-Agent и вывести топ-5 самых частых в порядке убывания.',
      codeSnippet: `cat access.log \\
  | awk -F'"' '{print $6}' \\
  | ___TODO___ \\
  | head -n 5`,
      starterInput: '',
      difficulty: 'middle',
      referenceHint: 'sort | uniq -c | sort -rn',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T10:05:00.000Z',
    },
    {
      id: 'task-linux-awk-out-pro',
      lessonId: 'lesson-bash-pipes-pro',
      subject: 'linux',
      topic: 'Bash и обработка потоков в Linux',
      title: 'Угадать вывод конвейера awk и sort -u в Linux',
      shortTitle: 'Вывод awk/sort',
      mode: 'pro',
      taskType: 'predict_output',
      language: 'bash',
      prompt:
        'Какой вывод напечатает эта команда в терминале Linux?',
      codeSnippet: `printf "root:100\\nwww:80\\nroot:100\\napp:50\\n" \\
  | awk -F: '$2 >= 80 {print $1}' \\
  | sort -u`,
      starterInput: '',
      difficulty: 'middle',
      referenceHint: 'root\nwww',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T12:10:00.000Z',
    },
    {
      id: 'task-linux-chmod-kid',
      lessonId: 'lesson-linux-scripts-kid',
      subject: 'linux-kid',
      topic: 'Скрипты bash и права chmod +x',
      title: 'Допиши команду, которая разрешает запуск скрипта в Linux',
      shortTitle: 'Права chmod +x',
      mode: 'kid',
      taskType: 'fill_code',
      language: 'bash',
      prompt:
        'Ты написал скрипт `hello.sh`. Замени `___TODO___` на команду прав доступа, чтобы скрипт можно было запустить строкой `./hello.sh`.',
      codeSnippet: `___TODO___ hello.sh
./hello.sh`,
      starterInput: '',
      difficulty: 'easy',
      referenceHint: 'chmod +x',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T12:58:00.000Z',
    },
    {
      id: 'task-linux-cd-out-kid',
      lessonId: 'lesson-linux-nav-kid',
      subject: 'linux-kid',
      topic: 'Первые команды Linux: ls и cd',
      title: 'Угадай, что напечатает команда pwd после переходов cd',
      shortTitle: 'Навигация cd/pwd',
      mode: 'kid',
      taskType: 'predict_output',
      language: 'bash',
      prompt:
        'Путешественник стартовал из папки `/home/user`. Что напечатает `pwd` в самом конце?',
      codeSnippet: `cd /home/user
mkdir -p games/quest
cd games/quest
cd ..
pwd`,
      starterInput: '',
      difficulty: 'easy',
      referenceHint: '/home/user/games',
      solved: false,
      attempts: [],
      createdAt: '2026-12-10T12:45:00.000Z',
    },
  ],
  suggestions: [
    // Python
    {
      id: 'sug-py-pytest-pro',
      subject: 'python',
      topic: 'Pytest фикстуры, parametrize и monkeypatch',
      title: 'Профессиональное тестирование кода на Pytest: фикстуры и моки',
      shortTitle: 'Тесты на Pytest',
      description: 'Изоляция зависимостей, параметризованные тесты и проверка граничных ошибок.',
      difficulty: 'middle',
      mode: 'pro',
      recommendedTaskType: 'fill_code',
    },
    {
      id: 'sug-py-dicts-kid',
      subject: 'python-kid',
      topic: 'Словари dict в Python: инвентарь героя',
      title: 'Словари в Python: храним характеристики героя игры',
      shortTitle: 'Словари Python',
      description: 'Учимся связывать имя предмета с его силой или ценой как в настоящей RPG.',
      difficulty: 'easy',
      mode: 'kid',
      recommendedTaskType: 'predict_output',
    },
    // Embedded
    {
      id: 'sug-emb-dma-pro',
      subject: 'embedded',
      topic: 'DMA и IDLE interrupt для приёма пакетов по UART в STM32',
      title: 'Приём пакетов переменной длины через DMA + UART IDLE',
      shortTitle: 'DMA + UART',
      description: 'Нулевая нагрузка на ядро Cortex-M при потоковом обмене телеметрией.',
      difficulty: 'senior',
      mode: 'pro',
      recommendedTaskType: 'fill_code',
    },
    {
      id: 'sug-emb-pwm-kid',
      subject: 'embedded-kid',
      topic: 'ШИМ (PWM) на микроконтроллере: плавная яркость и сервопривод',
      title: 'Плавный свет и поворот робота через ШИМ (PWM)',
      shortTitle: 'ШИМ для робота',
      description: 'Как менять яркость светодиода от 0% до 100% и поворачивать руку манипулятора.',
      difficulty: 'easy',
      mode: 'kid',
      recommendedTaskType: 'fill_code',
    },
    // Linux
    {
      id: 'sug-lnx-systemd-pro',
      subject: 'linux',
      topic: 'systemd timers вместо cron: точность и логирование',
      title: 'Планировщик systemd timers и контроль просроченных запусков',
      shortTitle: 'Таймеры systemd',
      description: 'Замена cron на unit-таймеры с Persistent=true и мониторингом в journalctl.',
      difficulty: 'middle',
      mode: 'pro',
      recommendedTaskType: 'fill_code',
    },
    {
      id: 'sug-lnx-grep-kid',
      subject: 'linux-kid',
      topic: 'Поиск текста в файлах через grep в консоли Linux',
      title: 'Детектив в терминале: ищем секретные слова командой grep',
      shortTitle: 'Поиск через grep',
      description: 'Учимся за долю секунды находить нужную строчку в огромных текстах и логах.',
      difficulty: 'easy',
      mode: 'kid',
      recommendedTaskType: 'predict_output',
    },
  ],
};
