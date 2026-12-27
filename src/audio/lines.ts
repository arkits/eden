import { type Sides, TEAMS, type TeamId } from "../data/teams.ts";
import { VENUES, type VenueId } from "../data/venues.ts";

/**
 * Every line the two commentators have recorded. Take 1 of `six` is public/audio/vo/six_1.mp3 when he says it and
 * six_f1.mp3 when she does. Lines about a side end in its id, and `versus` ends in both ids in alphabetical order.
 */
const HIS = {
	// ------------------------------------------------------------ calling the ball
	six: [
		"That is massive! All the way for six!",
		"Oh, he's hit that miles! Into the crowd it goes!",
		"Up, up, and gone! What a strike!",
		"That's gone into orbit! Six runs!",
		"He's picked the length early and he has launched it!",
		"Clean as a whistle! Maximum!",
		"Oh my word! That has gone a very long way!",
		"He's got all of that! It's sailing away for six!",
		"That's out of here! What a blow!",
		"Stand and deliver! That's enormous!",
	],
	four: [
		"Beautifully struck, and that'll race away for four!",
		"Pierced the gap! Nobody's stopping that!",
		"Crunched to the boundary! Four more!",
		"Oh, that is glorious timing. Four runs.",
		"Finds the rope! He's in fine touch here.",
		"Too good, too quick, and it's four!",
		"That's split the field! Four!",
		"Away it goes! He won't need to run for that!",
		"Hit hard, hit well, and it's four!",
		"There's the boundary! Lovely piece of batting.",
	],
	edgefour: [
		"Off the edge, and it runs away for four! Any way they come!",
		"That's not where he meant it, but he'll take four!",
	],
	bowled: [
		"Bowled him! Knocked him over!",
		"Timber! The stumps are lit up!",
		"Through the gate, and that is a ripper of a delivery!",
		"He's missed it, and he's lost his stumps!",
		"Right through him! The bails are gone!",
		"Clean bowled! He won't want to see that again!",
	],
	caught: [
		"In the air, and taken! He's gone!",
		"Straight down the fielder's throat! What a wicket!",
		"That's a super catch! Out!",
		"Up it goes, safe hands underneath it! Gone!",
		"He's picked out the fielder! That's the wicket!",
		"Held on to! And the batter has to go!",
	],
	caughtbehind: [
		"Edged and taken behind! The keeper makes no mistake!",
		"There's a nick! And the keeper's got it!",
		"Thin edge, safe gloves, and he's gone!",
	],
	lbw: [
		"Big appeal, and the finger goes up! LBW!",
		"That looked plumb! And he's given!",
		"Trapped in front! He has to go!",
	],
	runout: [
		"He's short of his ground! Run out!",
		"He's not going to make it! Run out!",
		"The throw's in, the bails are off, and he's gone!",
	],
	stumped: [
		"Out of his crease, and stumped! Lightning hands!",
		"He's come forward, he's missed it, and he's stumped!",
		"Brilliant work from the keeper! Stumped!",
	],
	dot: [
		"Good length, and well defended.",
		"No run. Tidy bowling.",
		"Straight to the fielder. Dot ball.",
		"Nothing doing there.",
		"Keeps him honest. No run.",
		"He can't get it away.",
		"Right on the money. No run.",
	],
	single: [
		"Nudged away, and they'll take the single.",
		"Easy run there. Keeps the scoreboard ticking.",
		"Just the one.",
		"Worked into space for a single.",
		"They'll rotate the strike.",
	],
	two: [
		"Good running between the wickets. They come back for two.",
		"Quick between the wickets, and that's two.",
		"They turn and come back. Two more.",
	],
	three: ["Great running! They'll get three for that."],
	beaten: [
		"Ooh, past the outside edge! So close!",
		"Beaten all ends up! Lovely delivery.",
		"Oh, that's gone past everything!",
		"How was that missed?",
		"He's played, and he's missed!",
	],
	edge: [
		"Edged, and it's away. That was lucky.",
		"There's an edge, but he survives.",
		"Thick edge there. Not quite what he wanted.",
	],
	dropped: [
		"Oh, he's put it down! That could be costly!",
		"It's gone down! He's been given another life!",
		"That's a chance, and it's spilled!",
	],
	wide: [
		"That's down the leg side. Wide called.",
		"Too wide, and the umpire's arms go out.",
		"That's got away from him. Wide ball.",
	],
	noball: ["He's overstepped. No ball, and it's a free hit to come.", "No ball! And the next one's a free hit!"],
	notout: ["Big shout, but the umpire's not interested.", "Not out, says the umpire!"],
	review: ["They want another look at this. We're going upstairs."],
	overturned: ["The decision is overturned! What a review!"],
	stands: ["The decision stands. No change there."],
	hattrick: ["It's a hat-trick! Three in three! Unbelievable!"],

	// ------------------------------------------------------------ the state of the match
	fifty: ["That's his half century! A superb innings.", "Fifty up! He's played beautifully."],
	hundred: ["A magnificent hundred! The whole ground is on its feet!", "That's a hundred! Take a bow!"],
	innings: [
		"And that is the end of the innings. We've got a real contest on our hands.",
		"That's the innings done. Everything to play for.",
	],
	lastover: ["This is the final over. Hold on to your seats.", "Six balls to go. Here comes the last over."],
	superover: ["It's a super over! One over each, winner takes all!"],
	tie: ["It's a tie! You could not write this script!", "Scores level! Nothing between these two sides!"],
	pressure: [
		"They need more than a run a ball now, and the pressure is building.",
		"The rate is climbing. They have to start taking risks.",
	],
	powerplay: [
		"The field goes back now. That's the end of the powerplay.",
		"Powerplay done. Now the fielders can spread out.",
	],

	// ------------------------------------------------------------ remarks on the other's call
	after_six: [
		"You don't see many hit better than that.",
		"The bowler won't want to watch the replay.",
		"The crowd loved every bit of that.",
	],
	after_four: ["The fielder had no chance.", "That's sharp placement."],
	after_wicket: ["That changes things.", "Just what the captain needed.", "The new batter has some work to do."],

	// ------------------------------------------------------------ grounds, by day and by night
	intro_gully_day: ["Good afternoon from Mumbai!"],
	intro_gully_night: ["Good evening from Mumbai!"],
	intro_marine_day: [
		"Good afternoon from Mumbai! The sun is beating down on Marine Bay Stadium, and the stands are full!",
	],
	intro_marine_night: [
		"Good evening from Marine Bay Stadium in Mumbai! The lights are on, and the noise is incredible!",
	],
	intro_shalimar_day: ["Hello from Lahore, and the Shalimar Gardens Ground! The sun is out, and so is the crowd!"],
	intro_shalimar_night: ["Good evening from Lahore! Shalimar Gardens is glowing under the lights tonight!"],
	intro_lords_day: ["Hello from London, and the St John's Wood Ground! A lovely day for cricket!"],
	intro_lords_night: ["Good evening from London! The St John's Wood Ground is under lights, and what a sight it is!"],
	intro_mcg_day: ["Good afternoon from Melbourne! Blue skies over Yarra Park Stadium, and a huge crowd in!"],
	intro_mcg_night: ["Good evening from Melbourne! Yarra Park Stadium is under lights, and it looks magnificent!"],
	intro_newlands_day: [
		"Good afternoon from Cape Town! Sunshine on Table Mountain, and cricket in front of it!",
		"Hello from Cape Town! Table Mountain behind us, and a full house in front of us!",
	],
	intro_newlands_night: ["Good evening from Cape Town! The lights are on at the Table Mountain Oval!"],
	rivals_marine: ["Good evening from Mumbai! The lights are on, the house is full, and it's India against Pakistan!"],
	rivals_shalimar: ["Welcome to Lahore! Golden sunshine, a packed house, and it's Pakistan against India!"],

	// ------------------------------------------------------------ sides
	versus_aus_eng: ["Australia against England! The oldest rivalry in cricket!"],
	versus_aus_ind: ["Australia against India! Two giants of the game!"],
	versus_aus_nz: ["Australia against New Zealand! Neighbours, and fierce rivals!"],
	versus_aus_pak: ["Australia against Pakistan! Expect some serious fast bowling!"],
	versus_aus_sa: ["Australia against South Africa! This one is always a battle!"],
	versus_eng_ind: ["England against India! What a contest this should be!"],
	versus_eng_nz: ["England against New Zealand! These two always give us a thriller!"],
	versus_eng_pak: ["England against Pakistan! Anything could happen here!"],
	versus_eng_sa: ["England against South Africa! Both sides mean business!"],
	versus_ind_nz: ["India against New Zealand! You won't want to miss a ball!"],
	versus_ind_pak: ["India against Pakistan! There is nothing else like it!"],
	versus_ind_sa: ["India against South Africa! Plenty of runs in these two sides!"],
	versus_nz_pak: ["New Zealand against Pakistan! Talent everywhere you look!"],
	versus_nz_sa: ["New Zealand against South Africa! Two superb fielding sides!"],
	versus_pak_sa: ["Pakistan against South Africa! Pace at both ends!"],
	first_ind: ["India will bat first. They'll want a fast start."],
	first_pak: ["Pakistan to bat first. Let's see what they can build."],
	first_aus: ["Australia will bat first, and they'll come out swinging."],
	first_eng: ["England to bat first. Expect fireworks."],
	first_sa: ["South Africa will bat first. Time to set the tone."],
	first_nz: ["New Zealand to bat first. A good start is everything."],
	chase_ind: ["India begin the chase. They know what they need."],
	chase_pak: ["Pakistan's chase starts now. Hold on tight."],
	chase_aus: ["Here come Australia, with a target to hunt down."],
	chase_eng: ["England's chase is under way."],
	chase_sa: ["South Africa start their chase. No time to waste."],
	chase_nz: ["New Zealand begin the chase. Plenty of work ahead."],
	runs_ind: ["India are on the move now."],
	runs_pak: ["Pakistan are enjoying this."],
	runs_aus: ["Australia will love that."],
	runs_eng: ["England are looking dangerous."],
	runs_sa: ["South Africa mean business."],
	runs_nz: ["New Zealand will take that all day."],
	blow_ind: ["That's a real blow for India."],
	blow_pak: ["Pakistan didn't need that."],
	blow_aus: ["That'll hurt Australia."],
	blow_eng: ["England will be disappointed with that."],
	blow_sa: ["South Africa have lost a big one there."],
	blow_nz: ["That's a setback for New Zealand."],
	win_ind: ["India win it! What a way to do it!"],
	win_pak: ["Pakistan win it! Absolutely sensational!"],
	win_aus: ["Australia win it! They've been outstanding!"],
	win_eng: ["England win it! What a performance!"],
	win_sa: ["South Africa win it! Listen to that noise!"],
	win_nz: ["New Zealand win it! They've done it in style!"],
};

export type Line = keyof typeof HIS;

const HERS: Partial<Record<Line, string[]>> = {
	six: [
		"That's huge! That is absolutely huge!",
		"High, handsome, and into the stands!",
		"He's cleared the rope with plenty to spare! Six!",
		"What a hit! You can stop watching, it's gone!",
		"Oh, he has smashed that! Six more!",
		"Right out of the middle, and right out of the park!",
		"The crowd can catch that one! Six runs!",
		"Bang! That's as clean as you'll see!",
	],
	four: [
		"Oh, shot! That's four all the way!",
		"Past the fielder and into the rope! Four!",
		"Gorgeous batting! Four to the total!",
		"That's raced away! No stopping it!",
		"He found the gap, and he found the boundary!",
		"Four runs! The bowler can only watch!",
		"That's been put away! Four!",
		"Brilliant placement, and a brilliant result! Four!",
	],
	edgefour: ["That flew off the edge! Four very lucky runs!", "Streaky! But they all count! Four!"],
	bowled: [
		"Got him! Stumps everywhere!",
		"Bowled! What a beauty!",
		"He's been cleaned up!",
		"Straight through the defence, and into the stumps!",
		"Oh, that's knocked him over! Big wicket!",
	],
	caught: [
		"He's hit it in the air, and he's caught!",
		"Taken! What a moment!",
		"That's a terrific catch! He has to go!",
		"Straight to hand! And that's the end of him!",
		"The catch is good! They've got their wicket!",
	],
	caughtbehind: [
		"He's nicked it! Caught behind!",
		"A little feather, and the keeper does the rest!",
		"That's the edge they wanted! Taken!",
	],
	lbw: [
		"That's hit him right in front! Out, LBW!",
		"Up goes the finger! He's gone, leg before!",
		"Huge shout, and it's out!",
	],
	runout: [
		"He's short! He's run out!",
		"Oh, that's a terrible way to go! Run out!",
		"Brilliant in the field! He's run out!",
	],
	stumped: ["The bails are off, and he's stumped!", "Quick as a flash behind the stumps! He's gone!"],
	dot: [
		"Solid. No run.",
		"No run there.",
		"Good ball, good answer.",
		"Found the fielder.",
		"That's a dot. The bowler will take it.",
		"Nowhere to go with that one.",
	],
	single: [
		"Tucked away for one.",
		"One run. Sensible cricket.",
		"That's an easy single.",
		"And they'll jog through for one.",
	],
	two: ["That's good hustle. Two runs.", "Pushed hard for the second, and they get it.", "Two to the total."],
	three: ["They've run three! That's hard work."],
	beaten: [
		"Oh, that was close!",
		"What a ball! He knew nothing about it!",
		"Past the bat! So unlucky for the bowler!",
		"That deserved a wicket!",
	],
	edge: [
		"That took the edge! He got away with it.",
		"Not in control of that one.",
		"A bit of luck for the batter there.",
	],
	dropped: [
		"Oh no! It's gone straight through his hands!",
		"He should have taken that! Dropped!",
		"That's a let-off! A big let-off!",
	],
	wide: ["That's a wide. An extra run.", "The radar's off there. Wide.", "Way off line, and that's called wide."],
	noball: ["That's a no ball! Free hit coming up!", "The front foot's over the line. No ball."],
	notout: ["Lots of noise, but it's not out!", "The umpire says no!"],
	review: ["They've reviewed it! This'll be interesting."],
	overturned: ["That's been overturned! They were right to ask!"],
	stands: ["So the on-field call stands."],
	hattrick: ["That's three in a row! A hat-trick! Incredible bowling!"],
	fifty: ["There's the fifty! What a knock this has been!", "Fifty for him! The bat goes up!"],
	hundred: ["He's got his hundred! What a special innings!", "Three figures! That's an innings to remember!"],
	innings: ["So that's the end of the innings, and the chase is on.", "Halfway through, and it's beautifully poised."],
	lastover: ["Last over! Nobody's leaving their seat!", "One more over to come. Every run matters."],
	superover: ["We're going to a super over! Don't go anywhere!"],
	tie: ["They can't be separated! It's a tie!"],
	pressure: ["They need a big over here.", "The asking rate keeps going up. Something has to give."],
	powerplay: [
		"That's the powerplay finished. Let's see how they adjust.",
		"Field restrictions are off. Runs get harder from here.",
	],
	after_six: [
		"That's pure timing, and a lot of muscle.",
		"The bowler missed his length, and he paid for it.",
		"I could watch that all day.",
	],
	after_four: ["That's just smart batting.", "You can't set a field for that."],
	after_wicket: [
		"That's a massive moment in this game.",
		"You can see what that means to them.",
		"They needed that one badly.",
	],
	intro_gully_day: ["Hello from Mumbai!"],
	intro_gully_night: ["Welcome to Mumbai!"],
	intro_marine_day: ["Hello from Mumbai! It's hot, it's loud, and it's a beautiful day at Marine Bay!"],
	intro_marine_night: ["Welcome to Mumbai! It's a warm night at Marine Bay Stadium, and this place is buzzing!"],
	intro_shalimar_day: [
		"What a sunny day in Lahore! The batters will want to make the most of this!",
		"Welcome to Lahore! The pitch is dry at Shalimar Gardens, and the spinners will be smiling!",
	],
	intro_shalimar_night: ["It's a lovely night in Lahore, and the lights are on at Shalimar Gardens!"],
	intro_lords_day: [
		"The sun is shining in London! There's no better place to spend a day!",
		"Welcome to London! There's a touch of green in the pitch here at St John's Wood!",
	],
	intro_lords_night: ["Night cricket in London! This is going to be special!"],
	intro_mcg_day: ["It's a bright, sunny day in Melbourne, and Yarra Park is filling up fast!"],
	intro_mcg_night: [
		"A big night in Melbourne! Yarra Park under lights never gets old!",
		"Welcome to Melbourne! There's bounce in this pitch, and the fast bowlers can't wait!",
	],
	intro_newlands_day: [
		"A perfect day in Cape Town! Just look at that mountain!",
		"Welcome to Cape Town! The Table Mountain Oval might just be the prettiest ground of them all!",
	],
	intro_newlands_night: ["It's a cool, clear night in Cape Town, and we're ready for some cricket!"],
	versus_aus_eng: ["Australia and England! You can feel the history!"],
	versus_aus_ind: ["Australia and India! Cricket doesn't get bigger than this!"],
	versus_aus_nz: ["Australia and New Zealand! Nobody wants to lose to the neighbours!"],
	versus_aus_pak: ["Australia and Pakistan! I'd buy a ticket for that!"],
	versus_aus_sa: ["Australia and South Africa! Neither side takes a backward step!"],
	versus_eng_ind: ["England and India! So much quality on show!"],
	versus_eng_nz: ["England and New Zealand! I think this one will go close!"],
	versus_eng_pak: ["England and Pakistan! Flair on both sides, and I can't wait!"],
	versus_eng_sa: ["England and South Africa! Big hitters, all the way down!"],
	versus_ind_nz: ["India and New Zealand! Two very smart cricket teams!"],
	versus_ind_pak: ["India and Pakistan! The whole world is watching!"],
	versus_ind_sa: ["India and South Africa! Somebody's going to put on a show!"],
	versus_nz_pak: ["New Zealand and Pakistan! I have no idea who wins this!"],
	versus_nz_sa: ["New Zealand and South Africa! It could come down to one mistake!"],
	versus_pak_sa: ["Pakistan and South Africa! The batters will need to be brave!"],
	first_ind: ["So India are batting first. Runs on the board, that's the plan."],
	first_pak: ["Pakistan are up first. The new ball will test them."],
	first_aus: ["Here come Australia. They won't hang around."],
	first_eng: ["England are batting first. This line-up goes deep."],
	first_sa: ["South Africa are in first. Watch the power in this side."],
	first_nz: ["New Zealand start with the bat. Calm heads needed."],
	chase_ind: ["India with the bat now, and a target in front of them."],
	chase_pak: ["Over to Pakistan. Can they chase it down?"],
	chase_aus: ["Australia to chase. I'd back them to have a real go."],
	chase_eng: ["England's turn. They love a chase."],
	chase_sa: ["Can South Africa chase this? We're about to find out."],
	chase_nz: ["New Zealand need a steady start to this chase."],
	runs_ind: ["That's exactly what India wanted."],
	runs_pak: ["That gets Pakistan going."],
	runs_aus: ["That's classic Australia."],
	runs_eng: ["England don't need a second invitation."],
	runs_sa: ["There's that South African power."],
	runs_nz: ["Lovely cricket from New Zealand."],
	blow_ind: ["India won't like the look of that."],
	blow_pak: ["That one hurts Pakistan."],
	blow_aus: ["Australia have to be careful now."],
	blow_eng: ["That's not in the England plan."],
	blow_sa: ["South Africa needed him to stay in."],
	blow_nz: ["A tough loss for New Zealand."],
	win_ind: ["It's India's game! What a victory!"],
	win_pak: ["Pakistan have done it! Brilliant from start to finish!"],
	win_aus: ["Australia take it! That's a champion performance!"],
	win_eng: ["England are the winners! They'll enjoy this one!"],
	win_sa: ["South Africa have won! Look at those celebrations!"],
	win_nz: ["New Zealand have won! What a team effort!"],
};

export type Voice = "his" | "hers";
export interface Take {
	file: string;
	/** What is said, for captions. */
	text: string;
}

/** Every recording one commentator has of a line. */
export const takes = (line: Line, voice: Voice): Take[] =>
	((voice === "his" ? HIS : HERS)[line] ?? []).map((text, i) => ({
		file: `vo/${line}_${voice === "his" ? "" : "f"}${i + 1}.mp3`,
		text,
	}));
export const ALL_LINES = Object.keys(HIS) as Line[];
/** Everything that could be said in a match, leaving out other grounds and sides. */
export const linesFor = (venue: VenueId, sides: Sides): Line[] => {
	const here: readonly string[] = [venue, ...sides];
	return ALL_LINES.filter((l) => l.split("_").every((k) => here.includes(k) || !(k in TEAMS || k in VENUES)));
};
const recorded = (line: string) => (Object.hasOwn(HIS, line) ? (line as Line) : undefined);
/** A line about one side. Undefined for the sides nobody has recorded yet, so the commentators leave it out. */
export const about = (what: "first" | "chase" | "runs" | "blow" | "win", team: TeamId) => recorded(`${what}_${team}`);
export const versus = (sides: Sides) => recorded(`versus_${[...sides].sort().join("_")}`);
