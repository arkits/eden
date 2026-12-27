# Commentary scripts awaiting recording

The [recording catalog](COMMENTARY.md) lists the audio already in Eden. These scripts cover the remaining calls for the ten new countries and ten IPL teams, plus new takes on match events.

Use Nathaniel for `his` and Vicky Cowan for `hers` with ElevenLabs v4. Record each line separately or leave a long pause between lines. Match the existing mono MP3s at 44.1 kHz and 80 kbps. Add the caption in [lines.ts](../src/audio/lines.ts), keeping the existing take numbers, then run `npm run commentary` and `npm test`.

## Wickets

Nathaniel has recorded these calls. Only Vicky’s replies are outstanding.

| Cue         | Hers                                            |
| ----------- | ----------------------------------------------- |
| `blow_sl`   | Sri Lanka will rue that one.                    |
| `blow_ban`  | That's stopped Bangladesh in their tracks.      |
| `blow_wi`   | A blow to the West Indies.                      |
| `blow_afg`  | That'll sting for Afghanistan.                  |
| `blow_zim`  | Zimbabwe could have done without that.          |
| `blow_ire`  | Ireland have lost a valuable wicket.            |
| `blow_sco`  | A setback for the Scots.                        |
| `blow_ned`  | That's a tough one for the Dutch.               |
| `blow_nep`  | Nepal have some thinking to do.                 |
| `blow_usa`  | That's a blow for the Americans.                |
| `blow_csk`  | That's quietened the Super Kings fans.          |
| `blow_mi`   | Mumbai have to start again.                     |
| `blow_rcb`  | A big wicket for the Royal Challengers to lose. |
| `blow_kkr`  | That's put the Knight Riders on the back foot.  |
| `blow_srh`  | The Sunrisers didn't need that.                 |
| `blow_dc`   | Delhi Capitals have a job to do now.            |
| `blow_rr`   | A wicket the Royals could ill afford.           |
| `blow_pbks` | That's a blow to the Kings.                     |
| `blow_gt`   | The Titans have to regroup.                     |
| `blow_lsg`  | That hurts the Super Giants.                    |

## Wins

| Cue        | His                                                   | Hers                                                           |
| ---------- | ----------------------------------------------------- | -------------------------------------------------------------- |
| `win_sl`   | Sri Lanka have done it! What a win!                   | Victory for Sri Lanka! Look at those celebrations!             |
| `win_ban`  | Bangladesh win! The flags are flying!                 | What a moment for Bangladesh! They've won it!                  |
| `win_wi`   | The West Indies win it! Let the party begin!          | Victory for the West Indies! All smiles out there!             |
| `win_afg`  | Afghanistan have won! Just listen to that roar!       | Afghanistan take the match! What a day for their fans!         |
| `win_zim`  | Zimbabwe win it! A day to remember!                   | They've done it! Zimbabwe are the winners!                     |
| `win_ire`  | Ireland have got home! What a result!                 | It's Ireland's day! They've won the match!                     |
| `win_sco`  | Scotland win! What a result for the Scots!            | Victory for Scotland! They'll savour this one!                 |
| `win_ned`  | The Netherlands have done it! A famous win!           | It's a Dutch victory! What a performance from the Netherlands! |
| `win_nep`  | Nepal win it! Listen to what it means to them!        | Nepal have won! The fans are going wild!                       |
| `win_usa`  | The United States have won! What a team effort!       | Victory for the United States! They've done it!                |
| `win_csk`  | Chennai Super Kings win it! A sea of yellow!          | Chennai have done it! The Super Kings take the match!          |
| `win_mi`   | Mumbai Indians have won! The dugout erupts!           | It's Mumbai's game! What a win for the Indians!                |
| `win_rcb`  | Royal Challengers Bengaluru win it! What a roar!      | Bengaluru have done it! Victory for the Royal Challengers!     |
| `win_kkr`  | Kolkata Knight Riders take the match!                 | It's a win for Kolkata! The Knight Riders are celebrating!     |
| `win_srh`  | Sunrisers Hyderabad have done it! What a performance! | Hyderabad win it! The Sunrisers come out on top!               |
| `win_dc`   | Delhi Capitals win! They've earned that one!          | A win for Delhi! The Capitals have done it!                    |
| `win_rr`   | Rajasthan Royals have won it! Sensational!            | The Royals take the match! What a win for Rajasthan!           |
| `win_pbks` | Punjab Kings are the winners! What a finish!          | Punjab have done it! Victory for the Kings!                    |
| `win_gt`   | Gujarat Titans win the match! Magnificent!            | Gujarat win it! The Titans can celebrate!                      |
| `win_lsg`  | Lucknow Super Giants take it! A brilliant win!        | Lucknow have won! What a day for the Super Giants!             |

## Matchups

| Cue               | His                                                              | Hers                                                            |
| ----------------- | ---------------------------------------------------------------- | --------------------------------------------------------------- |
| `versus_ind_sl`   | India against Sri Lanka! Plenty of familiar faces on both sides. | Sri Lanka and India! Watch the battle against spin.             |
| `versus_ban_ind`  | Bangladesh take on India! There'll be some noise here!           | India and Bangladesh! The stands are a picture.                 |
| `versus_ind_wi`   | India against the West Indies! Bring your catching gloves!       | West Indies and India! A lot of power out there today.          |
| `versus_afg_ind`  | Afghanistan against India! The spinners will fancy this.         | India and Afghanistan! What a test for the batters.             |
| `versus_ind_zim`  | India take on Zimbabwe! A big day for both captains.             | Zimbabwe and India! Can Zimbabwe get on top early?              |
| `versus_ind_ire`  | Ireland against India! What a stage for the Irish!               | India and Ireland! That new ball could be interesting.          |
| `versus_ind_sco`  | It's India against Scotland! Listen to that welcome.             | Scotland take on India! A chance to make a statement.           |
| `versus_ind_ned`  | The Netherlands against India! A big test for the Dutch.         | India and the Netherlands! Orange and blue all around us.       |
| `versus_ind_nep`  | Nepal take on India! What an occasion this is!                   | India and Nepal! You can hear the fans from miles away.         |
| `versus_ind_usa`  | The United States against India! We're all set.                  | India and the United States! A big crowd for this one.          |
| `versus_csk_mi`   | Chennai Super Kings against Mumbai Indians! What a rivalry!      | Mumbai and Chennai! Blue against yellow, here we go!            |
| `versus_csk_rcb`  | Chennai take on Bengaluru! A southern derby!                     | The Super Kings and the Royal Challengers! Listen to that roar! |
| `versus_csk_kkr`  | Chennai against Kolkata! Two very clever sides.                  | The Knight Riders face the Super Kings! This should be close.   |
| `versus_csk_srh`  | It's Chennai against Hyderabad! Power against guile.             | Sunrisers and Super Kings! Keep an eye on those openers.        |
| `versus_csk_dc`   | Delhi Capitals take on Chennai Super Kings!                      | Chennai and Delhi! The captains have plenty of options.         |
| `versus_csk_rr`   | Rajasthan Royals against Chennai Super Kings! What a prospect!   | Chennai and Rajasthan! A real test of nerve.                    |
| `versus_csk_pbks` | Punjab Kings against Chennai Super Kings! Only one winner!       | Chennai and Punjab! Which set of Kings will rule today?         |
| `versus_csk_gt`   | Gujarat Titans against Chennai Super Kings! Settle in!           | Chennai and Gujarat! Expect a battle right to the end.          |
| `versus_csk_lsg`  | Lucknow Super Giants take on Chennai Super Kings!                | Chennai and Lucknow! Two very different attacks.                |
| `versus_ire_sco`  | Ireland against Scotland! Plenty of pride at stake!              | Scotland and Ireland! There's always an edge to this one.       |
| `versus_ban_sl`   | Bangladesh against Sri Lanka! Never a dull moment!               | Sri Lanka and Bangladesh! This rivalry just keeps growing.      |
| `versus_afg_pak`  | Afghanistan take on Pakistan! What an atmosphere!                | Pakistan and Afghanistan! Watch those quick bowlers.            |
| `versus_mi_rcb`   | Mumbai Indians against Royal Challengers Bengaluru!              | Mumbai and Bengaluru! The noise is already deafening!           |
| `versus_kkr_mi`   | Kolkata take on Mumbai! Big names on both sides!                 | The Knight Riders and Mumbai Indians! What a contest in store!  |

## Match events

| Cue            | His                                                   | Hers                                             |
| -------------- | ----------------------------------------------------- | ------------------------------------------------ |
| `review`       | A review! Let's see what the pictures tell us.        | Straight to the third umpire. Let's have a look. |
| `overturned`   | They'll have to change that decision!                 | The review has turned it around!                 |
| `stands`       | The original decision stands.                         | No change. The umpire got it right.              |
| `three`        | Back they come for a third! That's excellent running. | They've squeezed three out of that!              |
| `hattrick`     | Three wickets in three balls! He's got a hat-trick!   | A hat-trick! He'll want to keep that ball!       |
| `superover`    | Here we go! A super over to settle it!                | One over apiece! Who can hold their nerve?       |
| `pressure`     | They'll have to find the boundary soon.               | Singles won't be enough from here.               |
| `lastover`     | One over left. Now then, who's got the nerve?         | Down to the last over. Every ball counts.        |
| `after_wicket` | The fielding side can sense an opening here.          | A new batter, and a chance to turn the screw.    |
| `after_four`   | Just watch the timing on the replay.                  | He knew where the gap was.                       |
| `after_six`    | Look how still he kept his head.                      | That's the sound every batter loves.             |
| `dropped`      | Oh, he had it! And out it came!                       | Down it goes! How much will that cost?           |
