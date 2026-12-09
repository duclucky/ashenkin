# Ashenkin: chữ ký, gas và chốt kết quả

Bản hosted dùng ví Circle gắn với đăng nhập ví hoặc email. Máy chủ chỉ ký các lời
gọi game được cho phép cho ví này. Ví đăng nhập xác thực danh tính; ví game giữ
NFT và trả phí các hành động do người chơi khởi tạo. Bản standalone có thể dùng
ví ngoài và yêu cầu chủ ví ký trực tiếp. Quyền đọc FHE tuân theo địa chỉ thực gọi
contract; khóa Lab dùng để đọc riêng, không phải quyền gửi giao dịch.

## Hành động nào lên chain và ai trả gas

| Hoạt động | Thực thi và chữ ký |
| --- | --- |
| Đăng nhập hosted | Ví ký SIWE một lần cho phiên đăng nhập hoặc email xác nhận bằng mã; khôi phục cùng ví game Circle. |
| Mint NFT, mở trận, tạo trứng, bắt đầu luyện và các lời gọi contract khác | Ví game Circle ký trên server và dùng ETH của ví game; ví ngoài tự ký khi chơi standalone. Approval có thể cần trước lời gọi dùng cZAMA. |
| Chốt trận, nở trứng, hoàn tất luyện | Sponsor tương tác gửi proof Zama bằng signer riêng khi dịch vụ được cấu hình và còn ngân sách. |
| Sự kiện Living Xenos | Worker offline dùng signer và ngân sách riêng; không cần người chơi ký hay claim từng kết quả. |
| Faucet gas | Ví faucet riêng cấp 0.002 ETH Sepolia mỗi tài khoản mỗi 24 giờ khi có tiền, không có trần tổng ngày toàn server. |
| Đấu tập, cốt truyện, replay, craft/equip đồ cosmetic | Xử lý trình duyệt/backend, không gửi giao dịch gameplay; phải có NFT mới tham gia chơi. Xem proof/replay công khai không cần NFT. |

Giảm popup không xóa giao dịch hay gas. Một trận săn vẫn gồm giao dịch mở trận,
FHE/Zama tạo proof và giao dịch chốt. Sponsor trả gas chốt thay người chơi, không
thay quyền sở hữu hay tự quyết định kết quả. [Ranh giới tin cậy](confidentiality.md).

## Cấp cuộc săn

`Start a hunt` dành một quái thường đang rảnh cho từng Keeper; khi không có cá thể
phù hợp và còn chỗ, `explore` tạo quái mới bằng RNG Zama. Người chơi không phải
chọn cùng một quái thường rồi đợi nhau. Danh sách shared rare sightings dành cho
cá thể có ít nhất hai trong bảy đặc điểm ngoại hình Rare/Mythic; đây là tiêu chí
ngoại hình công khai, không tiết lộ gen ẩn hoặc bảo đảm sức mạnh.

Reservation gắn với Keeper, NFT tham chiến và calldata cố định. Reservation chưa
bind hết hạn sau năm phút. Yêu cầu đã bind nhưng chưa rõ trạng thái không tự hết
hạn để tạo lượt gửi mới; backend tiếp tục đối soát. Cơ chế này điều phối đường
chơi hosted, không ngăn người khác gọi public contract trực tiếp. Contract vẫn
chặn bắt cùng một NFT hai lần; một sighting chung có thể đang giao chiến.

Colosseum hosted đặt `maxRoaming = 10000`, cooldown 180 giây; Lab vẫn giới hạn
10000 NFT trong dân số. Giá trị mặc định trong source Colosseum là 24 roaming,
nên deployment mới cần cấu hình owner rõ ràng. Giới hạn dân số và hồi chiêu của
champion vẫn được áp dụng.

## Gửi chốt song song

Signer chốt tương tác tách khỏi signer Living và faucet. SQLite journal lưu job
key, nonce, calldata, signed bytes và hash trước broadcast. Job key gồm chain,
contract, loại tác vụ, ID và handles. Tối đa tám giao dịch tương tác đang chờ;
chỉ cấp nonce/ký theo thứ tự, không chờ receipt trước mới gửi tác vụ tiếp theo.
Raw payload và key chỉ lưu trong dữ liệu riêng trên VPS.

Backend đọc trạng thái pending và handles trên chain, lấy proof KMS rồi đọc lại
trước khi gửi. Contract kiểm tra proof với handles đã lưu của chính trận, trứng
hoặc lượt luyện. Gọi lại cùng job đã lưu trả về hash đó trước khi tính proof mới.
Nếu nonce đang chờ không thuộc journal, thiếu nonce, hết cửa sổ hoặc không đủ
ngân sách, yêu cầu bị chặn trước khi ký.

Worker đối soát mỗi ba giây. Khi ACK bị mất hoặc process khởi động lại, worker
phát lại đúng signed bytes với cùng hash, không tạo chữ ký mới. Journal kiểm tra
sender, destination, nonce, calldata, value và receipt; hoàn tất sau block chứa
giao dịch cộng thêm hai block. UI đọc receipt và event mong đợi trước khi báo
kết quả. Thời gian lấy proof, mạng Circle/RPC, ngân sách và block Sepolia vẫn có
thể làm chậm một hành động.

A repeated hunt call with the same wallet, reservation and calldata returns its
recorded request even when cleanup has closed that reservation after a proven
pre-signing refusal. It does not reopen the encounter or ask Circle to sign
again. The client reads the original failure before requesting a fresh encounter.
A forged reservation or changed calldata cannot use this recovery path.

## Current and earlier Colosseum

New settlement requests use the deployment's `settlementWorld`, which includes
the active Colosseum address. The earlier `world=ashenkin` remains bound to the
previous Colosseum so persisted jobs and signed payloads retain their meaning.
A battle ID alone is never a cross-deployment identity. Both routes share the
same NFT Lab; accumulated public combat totals include both Colosseums.

The archive view allows pending proofs and defender withdrawals. It does not
offer new defender deposits or new exploration. The earlier Season remains
available to finish its existing season and prizes; the current Season points
to the replacement Colosseum.


## Khôi phục và thử lại

Backend chốt một block để đọc cùng lúc số dư và nonce đã mined của ví. Với từng
giao dịch Circle còn chờ, chỉ bỏ dự phòng khi hash, ví gửi, nonce đã dùng và receipt
thuộc block canonical đều khớp, đồng thời có ít nhất hai block sau block chứa giao
dịch. Giao dịch revert đã mined cũng đã trả gas. Backend kiểm tra lại hash của
block snapshot ngay trước khi ký; đọc thiếu dữ liệu hoặc gặp reorg không cho phép
giải phóng dự phòng. Cách này tránh tính lại phí đã trả trong số dư hiện tại.

Phần gas của các giao dịch chưa xác minh vẫn được dự phòng. Nếu tổng dự phòng và
lệnh mới vượt số dư, backend trả `CIRCLE_GAS_RESERVED` cùng `notSubmitted=true`
để thử lại có giới hạn. Circle vẫn có thể từ chối theo chính sách riêng của họ;
đối soát này không bỏ qua giới hạn của provider và không bảo đảm finality.
Log `keeper-circle-gas-reconciled` ghi hash/block/nonce để phân biệt phí đã trả
với giao dịch còn chờ, không ghi khóa hoặc payload ký.

Client có thể gửi `clientRequestId` UUID bền vững cùng lời gọi. API authenticated
`POST /api/keeper/transactions/recover` tra ID và calldata đã gắn với tài khoản:
trả request cũ nếu đã nhận; nếu chưa nhận thì lưu khóa hủy ID cũ trước khi trả
`notSubmitted=true`. Request đến muộn dùng ID đã khóa bị từ chối. Lượt săn cũ
chưa có UUID chỉ được phục hồi khi backend kiểm tra reservation và đóng nó;
không suy ra chưa gửi chỉ từ việc nonce chưa tăng. Việc đối soát không tự ký
hay cấp thêm ETH. Dữ liệu intent và trạng thái hủy phải lưu cùng keeper SQLite.

`GET /api/settlement?world=ashenkin&kind=battle&id=<id>&handles=<h1,h2,h3>` là phép
đọc để lấy hash/state đã biết. `preparing` cho biết proof đang được xử lý và client
phải tiếp tục chờ. `unknown` đơn lẻ không chứng minh rằng được phép ký lại.
Chỉ sponsor có journal bền vững mới trả thêm `retryable=true` khi không có job
đã lưu hoặc proof đang xử lý. Client được thử lại đúng cùng world, loại tác vụ,
ID và handles; đây là replay cùng job key, không phải tạo hành động mới. Nếu đã
ký giữa hai lượt đọc, POST trả hash cũ; nếu process khởi động lại, journal vẫn
ngăn cấp nonce mới cho cùng job. Các payload không khớp bị từ chối.

Từ chối trước khi gửi vì số dư không đủ cho riêng lệnh mới trả HTTP 409 với
`GAS_BALANCE_LOW` và `notSubmitted=true`; vượt giới hạn gas giao dịch dùng
`GAS_LIMIT_EXCEEDED`. Log giữ mã nguyên nhân và dấu chưa gửi, không ghi payload
provider hay thông tin xác thực. Những mã này khác `CIRCLE_GAS_RESERVED`, vốn
chỉ yêu cầu đợi dự phòng các giao dịch cũ được giải phóng.

Trình duyệt thử lại tối đa ba lần khi nhận HTTP 429 báo từ chối trước khi ký,
trong cùng hoạt cảnh. Với Circle đã báo FAILED vì dự phòng native gas và chưa có hash, backend
chỉ cho thử lại sau khi mô phỏng lại cùng lời gọi, kiểm tra số dư và nonce
latest/pending. Nếu chỉ đang vướng dự phòng của Circle, giao diện chờ ít nhất
30 giây giữa các lần, tối đa hai lần gửi thay thế. Nếu thiếu ETH thật, giao diện
hướng dẫn dùng faucet; không coi đây là một lần nhận thưởng thành công.
Timeout hoặc lỗi mạng chưa rõ kết quả phải đối soát thay
vì gửi một hành động mới. Sau reload, dùng Inbox hoặc Battle log để tiếp tục
việc đang chờ. Backend khôi phục những giao dịch đã có trong journal; điều này
không đồng nghĩa tự quét mọi sự kiện mở trận chưa được gửi tới dịch vụ chốt.

Worker của signer tương tác lưu từng phiên bản giao dịch trong journal. Khi
nonce đầu hàng chưa mined sau 90 giây, worker lấy quote phí mới và tăng cả
maxFee lẫn priority fee ít nhất 12,5%, đồng thời giữ nguyên nonce, contract,
calldata, gas limit và giá trị ETH bằng 0. Mỗi phiên bản được ghi trước khi
phát, kiểm tra chain/signer, số dư và trần phí đã cấu hình; tối đa 20 lần thay
thế cho mỗi job. Quote cho giao dịch mới có priority floor 0,001 gwei. Khi
vượt trần hoặc thiếu số dư, worker dừng tăng phí và ghi rõ nguyên nhân.
Đây là phục hồi cùng hành động, không tạo kết quả game mới hay đổi proof FHE.

Cả hash cũ và mới đều được theo dõi: nếu một phiên bản đã mined, worker chờ
hai block tiếp theo trước khi giải phóng nonce. API status trả lineage hash
thay thế cùng signer, nonce và digest calldata. Trình duyệt và bot kiểm tra
lineage và giao dịch trên chain trước khi tiếp tục, không POST lại job chỉ vì
hash ban đầu chưa có receipt. Dữ liệu phiên bản phải được backup cùng journal;
rollback code cần giữ khả năng đọc lineage sau khi đã ký giao dịch thay thế.

Nếu không có key tương tác riêng, backend giữ cơ chế signer chung thận trọng.
Nếu chưa cấu hình sponsor hoặc sponsor tạm không khả dụng, người chơi có thể
chốt bằng ví qua Inbox. [Cấu hình signer và lưu trữ](configuration.md#optional-funding-services).

## Kiểm chứng

- [Test pipeline backend](../backend/lib/settlement-pipeline.test.js) kiểm tra
  nonce riêng, giới hạn pending/ngân sách, chống trùng calldata, restart và mất ACK.
- [Test tích hợp hợp đồng](../contracts/test/SettlementPipeline.ts) gửi ba trận
  trước khi mining rồi đối chiếu từng receipt, kết quả và journal.
- [Bằng chứng Sepolia và phạm vi kiểm thử](verification.md#november-20-hunts-and-pipelined-settlement)
  ghi các settlement cùng block. Khoảng 4–10 giây đã đo chỉ tính từ ký/phát tới
  mining, không phải toàn bộ hành động hay cam kết độ trễ.
- Proof Center so khớp ba bit thắng hiệp với kết quả KMS và bản ghi đã chốt.
  Gen, sức mạnh, kế hoạch và roll vẫn theo ACL FHE; ngẫu nhiên từ `FHE.rand*`
  trong contract, không thay bằng RNG backend.

## Số đo gas tham chiếu ngày 16/11/2026

Các số sau thuộc thế giới Chimera v2 tại thời điểm đo, không phải quote phí cho
bản Ashenkin hoặc trạng thái chain hôm nay.

| Luồng | Giao dịch đã quan sát | Gas từ receipt |
| --- | --- | --- |
| Wild Hunt #1 | Mở có tạo quái hoang, rồi chốt ba hiệp | 11007430 + 981598 = 11989028 |
| Nursery #8 × #9 | Tạo trứng và nở, chưa gồm approval lần đầu | 8638270 + 3064475 = 11702745 |
| Wishing Well | Mint test token, allowance, wrap | 1082874 |
| Quest Board | Check-in và nhận một nhiệm vụ | 3197254 |

Trên cùng snapshot đó, `eth_estimateGas` trả 10835071 cho `explore` và 4670608
cho `challengeWild` với quái có sẵn. Chênh lệch khoảng 57% chỉ ở bước mở trận;
không phải mức giảm đã thanh toán của toàn trận. [Receipt và bối cảnh gốc](qa-sepolia-v2-2026-11-16.md).
