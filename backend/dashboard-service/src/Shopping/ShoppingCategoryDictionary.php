<?php

declare(strict_types=1);

namespace App\Shopping;

/**
 * Built-in Polish + English keyword dictionary of the classifier (no external service: product names
 * never leave the stack). Entries are written naturally (with diacritics, plural or singular) and are
 * normalized and indexed once per process by {@see ShoppingCategoryClassifier}.
 *
 * `words`: single words and multi-word phrases, weight 1 (phrases 3). `strong`: modifiers that decide the
 * category of the whole name even next to a food word ("sok jablkowy" = beverage, "mrozone warzywa" = frozen).
 * A word listed twice keeps its first category in the order of {@see ShoppingCategory}, so collisions are
 * deterministic. Dry goods (rice, pasta, groats, cereal) have no category on purpose: they stay "Other".
 */
final class ShoppingCategoryDictionary
{
    /** @return array<string, array{words: list<string>, strong: list<string>}> keyed by ShoppingCategory value */
    public static function entries(): array
    {
        return [
            ShoppingCategory::Dairy->value => [
                'words' => [
                    'mleko', 'mleczko', 'mleczny', 'smietana', 'smietanka', 'jogurt', 'jogurt naturalny', 'kefir', 'maslanka', 'maslo',
                    'maslo extra', 'ser', 'sery', 'serek', 'twarog', 'twarozek', 'mozzarella', 'parmezan', 'cheddar', 'gouda',
                    'edam', 'feta', 'ricotta', 'mascarpone', 'camembert', 'brie', 'oscypek', 'ser zolty', 'ser bialy', 'ser topiony',
                    'serek wiejski', 'serek homogenizowany', 'jajko', 'jajka', 'jaja', 'jajo', 'margaryna', 'skyr', 'actimel', 'danio',
                    'bita smietana', 'jogurt grecki', 'kajmak', 'maslo klarowane', 'mleko zageszczone', 'mleko w proszku', 'milk',
                    'cream', 'butter', 'cheese', 'yogurt', 'yoghurt', 'eggs', 'egg', 'curd', 'cottage cheese', 'sour cream',
                    'whipped cream', 'ghee', 'margarine', 'creme fraiche', 'cream cheese', 'halloumi', 'gorgonzola', 'emmental',
                    'mleko kokosowe', 'dairy', 'dessert mleczny', 'budyn', 'ser kozi',
                ],
                'strong' => [],
            ],
            ShoppingCategory::Meat->value => [
                'words' => [
                    'mieso', 'wolowina', 'wieprzowina', 'schab', 'karkowka', 'zeberka', 'kurczak', 'filet z kurczaka', 'indyk',
                    'kaczka', 'szynka', 'kielbasa', 'parowki', 'boczek', 'salami', 'kabanos', 'pasztet', 'mielone', 'mieso mielone',
                    'poledwica', 'lopatka', 'udko', 'skrzydelka', 'ryba', 'ryby', 'losos', 'dorsz', 'tunczyk', 'sledz', 'makrela',
                    'karp', 'pstrag', 'krewetki', 'watrobka', 'cielecina', 'baranina', 'golonka', 'poledwiczki', 'polędwica',
                    'kotlet', 'kotlety', 'burger', 'hot dog', 'kielbaski', 'mortadela', 'wedlina', 'wedliny', 'pierś z kurczaka',
                    'beef', 'pork', 'chicken', 'turkey', 'ham', 'sausage', 'sausages', 'bacon', 'steak', 'lamb', 'veal', 'fish',
                    'salmon', 'tuna', 'cod', 'shrimp', 'prawns', 'mince', 'minced meat', 'meat', 'duck', 'ribs', 'meatballs',
                    'pulled pork', 'jerky', 'sardines', 'trout', 'herring', 'mackerel',
                ],
                'strong' => [],
            ],
            ShoppingCategory::Fruits->value => [
                'words' => [
                    'jablko', 'jablka', 'jablek', 'gruszka', 'gruszki', 'banan', 'banany', 'pomarancza', 'pomarancze', 'cytryna', 'cytryny',
                    'limonka', 'mandarynka', 'mandarynki', 'klementynki', 'grejpfrut', 'winogrona', 'truskawki', 'truskawka', 'maliny',
                    'jagody', 'borowki', 'czeresnie', 'wisnie', 'sliwki', 'brzoskwinia', 'brzoskwinie', 'nektarynka', 'morela',
                    'morele', 'arbuz', 'melon', 'ananas', 'mango', 'kiwi', 'awokado', 'granat', 'figi', 'daktyle', 'owoce', 'porzeczki',
                    'agrest', 'kokos', 'papaja', 'owoc',
                    'apple', 'apples', 'pear', 'banana', 'orange', 'lemon', 'lime', 'tangerine', 'grapefruit', 'grapes', 'strawberry',
                    'raspberry', 'blueberry', 'blackberry', 'cherry', 'plum', 'peach', 'nectarine', 'apricot', 'watermelon',
                    'pineapple', 'avocado', 'pomegranate', 'fig', 'dates', 'fruit', 'fruits', 'berries', 'coconut', 'cranberry',
                ],
                'strong' => [],
            ],
            ShoppingCategory::Vegetables->value => [
                'words' => [
                    'marchew', 'marchewka', 'marchewki', 'ziemniaki', 'ziemniak', 'cebula', 'czosnek', 'pomidor', 'pomidory', 'ogorek',
                    'ogorki', 'papryka', 'salata', 'kapusta', 'brokul', 'brokuly', 'kalafior', 'szpinak', 'seler', 'pietruszka',
                    'por', 'buraki', 'burak', 'rzodkiewka', 'cukinia', 'baklazan', 'dynia', 'kukurydza', 'groszek', 'fasola',
                    'grzyby', 'pieczarki', 'szparagi', 'rukola', 'jarmuz', 'brukselka', 'batat', 'warzywa', 'warzywo', 'koperek',
                    'szczypiorek', 'natka pietruszki', 'kiszone ogorki', 'kapusta kiszona', 'salatka', 'mieszanka salatek',
                    'carrot', 'carrots', 'potato', 'potatoes', 'onion', 'garlic', 'tomato', 'tomatoes', 'cucumber', 'bell pepper',
                    'lettuce', 'cabbage', 'broccoli', 'cauliflower', 'spinach', 'celery', 'leek', 'beetroot', 'radish', 'zucchini',
                    'courgette', 'eggplant', 'aubergine', 'pumpkin', 'corn', 'peas', 'beans', 'mushrooms', 'asparagus', 'arugula',
                    'kale', 'vegetables', 'veggies', 'salad', 'sweet potato', 'spring onion',
                ],
                'strong' => [],
            ],
            ShoppingCategory::Bakery->value => [
                'words' => [
                    'chleb', 'chleba', 'bulka', 'bulki', 'bagietka', 'rogal', 'rogale', 'croissant', 'drozdzowka', 'paczek', 'paczki',
                    'ciasto', 'tort', 'babka', 'chalka', 'tosty', 'tost', 'maka', 'drozdze', 'proszek do pieczenia', 'sernik',
                    'muffin', 'preclel', 'precel', 'pita', 'tortilla', 'wrap', 'bagel', 'pieczywo', 'bulka tarta', 'ciasto francuskie',
                    'ciasto drozdzowe', 'szarlotka', 'makowiec', 'keks', 'biszkopt', 'bulki hot dog', 'chleb tostowy', 'chleb razowy',
                    'bread', 'bun', 'buns', 'baguette', 'loaf', 'cake', 'pie', 'flour', 'yeast', 'baking powder', 'pastry', 'donut',
                    'doughnut', 'roll', 'rolls', 'sourdough', 'toast', 'brioche', 'cupcake', 'bakery', 'pizza dough', 'cukier puder',
                ],
                'strong' => [],
            ],
            ShoppingCategory::Beverages->value => [
                'words' => [
                    'woda', 'wody', 'woda mineralna', 'woda gazowana', 'cola', 'pepsi', 'fanta', 'sprite', 'lemoniada', 'piwo', 'wino',
                    'wodka', 'whisky', 'whiskey', 'rum', 'gin', 'szampan', 'prosecco', 'herbata', 'kawa', 'kawa rozpuszczalna',
                    'kakao', 'napoj energetyczny', 'red bull', 'tonik', 'syrop', 'oranzada', 'kompot', 'cydr', 'likier', 'nektar',
                    'smoothie', 'kombucha', 'espresso', 'latte', 'cappuccino', 'napoj roslinny', 'mleko owsiane', 'mleko sojowe',
                    'mleko migdalowe', 'brandy', 'koniak', 'tequila', 'nalewka', 'piwo bezalkoholowe', 'woda niegazowana', 'izotonik',
                    'water', 'mineral water', 'sparkling water', 'soda', 'beer', 'wine', 'vodka', 'tea', 'coffee', 'cocoa', 'lemonade',
                    'spirits', 'liquor', 'champagne', 'energy drink', 'cider', 'soft drink', 'iced tea', 'oat milk', 'soy milk',
                    'almond milk', 'sparkling', 'ginger beer',
                ],
                'strong' => ['sok', 'soki', 'juice', 'napoj', 'napoje', 'drink', 'drinks', 'beverage', 'beverages'],
            ],
            ShoppingCategory::Snacks->value => [
                'words' => [
                    'chipsy', 'chrupki', 'paluszki', 'orzeszki', 'orzechy', 'migdaly', 'nerkowce', 'pistacje', 'popcorn', 'krakersy',
                    'ciastka', 'ciasteczka', 'herbatniki', 'czekolada', 'batonik', 'baton', 'cukierki', 'cukierek', 'zelki', 'lizak',
                    'wafelek', 'wafle', 'draze', 'ptasie mleczko', 'michalki', 'praliny', 'chalwa', 'rodzynki', 'suszone owoce',
                    'slonecznik', 'pestki', 'guma do zucia', 'nutella', 'dzem', 'miod', 'orzechy wloskie', 'orzechy laskowe',
                    'orzeszki ziemne', 'przekaski', 'przekaska', 'precelki', 'lentilki', 'milka', 'snickers', 'mars', 'kinder',
                    'chips', 'crisps', 'cookies', 'cookie', 'biscuits', 'chocolate', 'candy', 'gum', 'nuts', 'peanuts', 'almonds',
                    'cashews', 'pretzels', 'crackers', 'wafer', 'gummy', 'gummies', 'sweets', 'snack', 'snacks', 'granola bar',
                    'peanut butter', 'jam', 'honey', 'marshmallow', 'trail mix', 'dried fruit', 'masło orzechowe',
                ],
                'strong' => [],
            ],
            ShoppingCategory::Frozen->value => [
                'words' => [
                    'mrozonki', 'mrozonka', 'pizza mrozona', 'frytki', 'paluszki rybne', 'nuggetsy', 'nuggets', 'sorbet', 'kostki lodu',
                    'gofry mrozone', 'pierogi mrozone', 'kotlety mrozone', 'mrozone owoce', 'mrozone warzywa', 'hash browns',
                    'fish fingers', 'ice cubes', 'frozen pizza', 'frozen vegetables', 'frozen fruit', 'french fries', 'ice cream',
                    'lody waniliowe', 'lody czekoladowe', 'mrozona pizza', 'bryla lodu', 'popsicle', 'zamrozone',
                    'mrozony szpinak', 'mrozona zupa', 'mrozone ryby', 'mrozone krewetki', 'mrozone maliny', 'mrozone truskawki',
                    'frozen yogurt', 'frozen berries', 'frozen peas', 'frozen fish', 'frozen meals', 'frozen dinner',
                    'gotowe dania mrozone',
                ],
                'strong' => ['mrozony', 'mrozona', 'mrozone', 'frozen', 'lody', 'mrozonki', 'mrozonka', 'ice cream', 'sorbet'],
            ],
            ShoppingCategory::Spices->value => [
                'words' => [
                    'sol', 'pieprz', 'papryka slodka', 'papryka ostra', 'papryka mielona', 'cynamon', 'kurkuma', 'oregano', 'bazylia', 'tymianek',
                    'majeranek', 'rozmaryn', 'lubczyk', 'curry', 'imbir', 'galka muszkatolowa', 'goździki', 'gozdziki', 'ziele angielskie',
                    'lisc laurowy', 'kminek', 'kmin rzymski', 'chili', 'wanilia', 'cukier waniliowy', 'vegeta', 'maggi', 'kostka rosolowa',
                    'bulion', 'przyprawa', 'przyprawy', 'ocet', 'musztarda', 'ketchup', 'majonez', 'sos', 'sos sojowy', 'olej',
                    'oliwa', 'oliwa z oliwek', 'cukier', 'cukier trzcinowy', 'olej rzepakowy', 'ocet balsamiczny', 'chrzan', 'tabasco',
                    'przyprawa do miesa', 'ziola', 'ziola prowansalskie', 'sol morska', 'pieprz czarny', 'pieprz cayenne', 'sos pomidorowy',
                    'salt', 'pepper', 'cinnamon', 'turmeric', 'thyme', 'marjoram', 'rosemary', 'ginger', 'nutmeg', 'cloves',
                    'bay leaf', 'cumin', 'vanilla', 'sugar', 'vinegar', 'mustard', 'mayonnaise', 'sauce', 'soy sauce', 'oil', 'olive oil',
                    'spice', 'spices', 'seasoning', 'paprika', 'bouillon', 'stock cube', 'herbs', 'cayenne', 'garlic powder', 'brown sugar',
                    'sriracha', 'pesto', 'cinnamon sticks', 'sesame', 'sezam',
                ],
                'strong' => [],
            ],
            ShoppingCategory::Household->value => [
                'words' => [
                    'papier toaletowy', 'recznik papierowy', 'reczniki papierowe', 'plyn do naczyn', 'proszek do prania', 'plyn do prania',
                    'plyn do plukania', 'kapsulki do prania', 'tabletki do zmywarki', 'odswiezacz', 'srodek czyszczacy', 'plyn do podlog',
                    'plyn do szyb', 'domestos', 'ludwik', 'cif', 'gabki', 'gabka', 'zmywak', 'worki na smieci', 'worki', 'folia aluminiowa',
                    'papier do pieczenia', 'folia spozywcza', 'torebki sniadaniowe', 'serwetki', 'swieczki', 'swieczka', 'zapalki',
                    'baterie', 'bateria', 'zarowka', 'mop', 'szczotka', 'scierka', 'scierki', 'rekawiczki', 'odkamieniacz', 'kostka do wc',
                    'wybielacz', 'plyn do wc', 'odplamiacz', 'sol do zmywarki', 'nabłyszczacz', 'karma dla psa', 'karma dla kota', 'zarowki',
                    'kapsulki do zmywarki', 'torebki foliowe', 'zapach do auta', 'chemia domowa', 'srodek do czyszczenia',
                    'dish soap', 'laundry detergent', 'toilet paper', 'paper towels', 'trash bags', 'garbage bags', 'sponge', 'sponges',
                    'bleach', 'cleaner', 'detergent', 'fabric softener', 'batteries', 'light bulb', 'candles', 'matches', 'aluminium foil',
                    'aluminum foil', 'cling film', 'napkins', 'dishwasher tablets', 'air freshener', 'mop', 'broom', 'gloves', 'cat litter',
                    'zwirek dla kota',
                ],
                'strong' => [],
            ],
            ShoppingCategory::Hygiene->value => [
                'words' => [
                    'mydlo', 'szampon', 'odzywka do wlosow', 'zel pod prysznic', 'pasta do zebow', 'szczoteczka do zebow', 'nic dentystyczna',
                    'plyn do plukania jamy ustnej', 'dezodorant', 'antyperspirant', 'krem', 'balsam', 'maseczka', 'perfumy', 'podpaski',
                    'tampony', 'wkladki higieniczne', 'pieluchy', 'chusteczki nawilzane', 'chusteczki higieniczne', 'chusteczki', 'waciki',
                    'patyczki higieniczne', 'maszynka do golenia', 'pianka do golenia', 'zel do golenia', 'plyn micelarny', 'krem do rak',
                    'zel do higieny intymnej', 'plastry', 'pomadka', 'lakier do paznokci', 'zmywacz do paznokci', 'plyn do kapieli',
                    'krem do twarzy', 'krem z filtrem', 'szampon do wlosow', 'mydlo w plynie', 'odzywka', 'lakier do wlosow', 'tusz do rzes',
                    'soap', 'shampoo', 'conditioner', 'shower gel', 'toothpaste', 'toothbrush', 'floss', 'mouthwash', 'deodorant', 'lotion',
                    'body lotion', 'face cream', 'sunscreen', 'perfume', 'tampons', 'pads', 'diapers', 'wet wipes', 'tissues', 'cotton pads',
                    'cotton buds', 'razor', 'shaving foam', 'bandaids', 'hand cream', 'lip balm', 'nail polish', 'makeup remover', 'bath gel',
                    'hand soap', 'sanitary pads',
                ],
                'strong' => [],
            ],
            ShoppingCategory::Other->value => [
                'words' => [],
                'strong' => [],
            ],
        ];
    }
}
