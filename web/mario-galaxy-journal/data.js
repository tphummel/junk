// Super Mario Galaxy stars, grouped by observatory dome and galaxy. Names follow the checklist as given.
// Use "Add custom" in the app for anything missing. Ids are stable; do not renumber them.
const domes = [
  ['Terrace', [
    ['Good Egg Galaxy', ['Dino Piranha', 'A Snack of Cosmic Proportions', "King Kaliente's Battle Fleet", 'Dino Piranha Speed Run', 'Purple Coin Omelet', 'Luigi on the Roof (Green)']],
    ['Honeyhive Galaxy', ['Bee Mario/Luigi Takes Flight', 'Trouble on the Tower', 'Big Bad Bugaboom', 'Honeyhive Cosmic Mario/Luigi Race', "Honeyhive's Purple Coins", 'Luigi in the Honeyhive Kingdom (Green)']],
    ['Loopdeeloop Galaxy', ['Surfing 101']],
    ['Flipswitch Galaxy', ['Painting the Planet Yellow']],
    ["Bowser Jr.'s Robot Reactor", ["Megaleg's Moon"]],
  ]],
  ['Fountain', [
    ['Space Junk Galaxy', ['Pull Star Path', "Kamella's Airship Attack", "Tarantox's Tangled Web", 'Pull Star Path Speed Run', 'Purple Coin Spacewalk', "Yoshi's Unexpected Appearance"]],
    ['Battlerock Galaxy', ['Battlerock Barrage', 'Breaking into the Battlerock', 'Topmaniac and the Topman Tribe', "Topmaniac's Daredevil Run", 'Purple Coins on the Battlerock', "Battlerock's Garbage Dump", 'Luigi Under the Saucer (Green)']],
    ['Rolling Green Galaxy', ['Rolling in the Clouds']],
    ['Hurry Scurry Galaxy', ['Shrinking Satellite']],
    ["Bowser's Star Reactor", ['The Fiery Stronghold']],
  ]],
  ['Kitchen', [
    ['Beach Bowl Galaxy', ['Sunken Treasure', 'Passing the Swim Test', 'The Secret Undersea Cavern', 'Fast Foes on the Cyclone Stone', 'Beachcombing for Purple Coins', 'Wall Jumping Up Waterfalls']],
    ['Ghostly Galaxy', ['Luigi and the Haunted Mansion', 'A Very Spooky Sprint', 'Beware of Bouldergeist', "Bouldergeist's Daredevil Run", 'Purple Coins in the Bone Pen', 'Matter Splatter Mansion']],
    ['Bubble Breeze Galaxy', ['Through the Poison Swamp']],
    ['Buoy Base Galaxy', ['The Floating Fortress', 'The Secret of Buoy Base (Green)']],
    ["Bowser Jr.'s Airship Armada", ['Sinking the Airships']],
  ]],
  ['Bedroom', [
    ['Gusty Garden Galaxy', ['Bunnies in the Wild', 'The Dirty Tricks of Major Burrows', "Gusty Garden's Gravity Scramble", "Major Burrows' Daredevil Run", 'Purple Coins on the Puzzle Cube', 'The Golden Chomp']],
    ['Freezeflame Galaxy', ['The Frozen Peak of Baron Brrr', "Freezeflame's Blistering Core", 'Hot and Cold Collide', 'Frosty Cosmic Mario/Luigi Race', 'Purple Coins on the Summit', 'Conquering the Summit']],
    ['Dusty Dune Galaxy', ['Soaring on the Desert Winds', 'Blasting Through the Sand', 'Sunbaked Sand Castle', 'Sandblast Speed Run', 'Purple Coins in the Desert', 'Bullet Bill on Your Back', 'Treasure of the Pyramid (Green)']],
    ['Honeyclimb Galaxy', ['Scaling the Sticky Wall']],
    ["Bowser's Dark Matter Plant", ['Darkness on the Horizon']],
  ]],
  ['Engine Room', [
    ['Gold Leaf Galaxy', ['Star Bunnies on the Hunt', 'Cataquack to the Skies', 'When It Rains, It Pours', 'Cosmic Mario/Luigi Forest Race', 'Purple Coins in the Woods', 'The Bell on the Big Tree']],
    ['Sea Slide Galaxy', ['Going After Guppy', 'Faster than a Speeding Penguin', 'The Silver Stars of Sea Slide', 'Underwater Cosmic Mario/Luigi Race', 'Purple Coins by the Seaslide', "Hurry, He's Hungry"]],
    ['Toy Time Galaxy', ['Heavy Metal Mecha Bowser', 'Mario/Luigi Meets Mario', 'Bouncing Down Cake Lane', 'Fast Foes of Toy Time', "Luigi's Purple Coins", 'The Flipswitch Chain']],
    ['Bonefin Galaxy', ["Kingfin's Dangerous Waters"]],
    ["Bowser Jr.'s Lava Reactor", ["King Kaliente's Spicy Return"]],
  ]],
  ['Garden', [
    ['Deep Dark Galaxy', ['The Underground Ghost Ship', 'Bubble Blastoff', 'Guppy and the Underground Lake', 'Ghost Ship Daredevil Run', 'Plunder the Purple Coins', 'Boo in a Box']],
    ['Dreadnought Galaxy', ['Infiltrating the Dreadnought', "Dreadnought's Colossal Cannons", 'Revenge of the Topman Tribe', 'Topman Tribe Speed Run', "Battlestation's Purple Coins", "Dreadnought's Garbage Dump"]],
    ['Melty Molten Galaxy', ['The Sinking Lava Spire', 'Through the Meteor Storm', 'Fiery Dino Piranha', 'Lava Spire Daredevil Run', 'Red-Hot Purple Coins', 'Burning Tide']],
    ['Matter Splatter Galaxy', ['Watch Your Step', 'The Center of the Universe']],
  ]],
  ['Final', [
    ["Bowser's Galaxy Reactor", ['The Fate of the Universe']],
  ]],
];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export default {
  app: 'mario-galaxy-journal',
  title: 'Super Mario Galaxy journal',
  unit: 'star',
  clearedLabel: 'Stars logged',
  coinLabel: 'Coins collected',
  points: false,
  time: true, // the clear time the game shows after each star
  systems: ['Wii', 'Wii U (Wii mode)', 'Super Mario 3D All-Stars (Switch)', 'Emulator', 'Other'],
  groups: domes.flatMap(([dome, galaxies]) => galaxies.map(([galaxy, stars]) => ({
    label: `${galaxy} (${dome})`,
    items: stars.map((s) => ({ id: `smg-${slug(galaxy)}-${slug(s)}`, name: `${galaxy}: ${s}` })),
  }))),
};
