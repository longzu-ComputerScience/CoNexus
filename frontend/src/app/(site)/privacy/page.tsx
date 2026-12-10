import type { Metadata } from "next";
import Link from "next/link";

import { Bullets, LegalPage, OwnerConfirm, type LegalSection } from "@/components/legal";

export const metadata: Metadata = {
  title: "Chính sách bảo mật",
  description: "CoNexus thu thập, sử dụng, chia sẻ, lưu trữ và xóa dữ liệu của bạn như thế nào, kể cả dữ liệu nhận từ Google và GitHub.",
};

const UPDATED = "10/12/2026";

/*
 * Every statement here describes what the code does today (backend conexus/: services/accounts.py,
 * services/google_signin.py, api/github.py, skills/github.py, assistant/, analytics.py, tasks.py housekeeping).
 * Change the text when the behaviour changes, and update UPDATED.
 */
const SECTIONS: LegalSection[] = [
  {
    id: "pham-vi",
    title: "Phạm vi và đơn vị vận hành",
    body: (
      <>
        <p>
          Chính sách này áp dụng cho trang web CoNexus và các dịch vụ đi kèm: danh mục cuộc thi cho sinh viên, tìm đồng đội, hồ sơ năng
          lực và trợ lý. CoNexus là sản phẩm đang thử nghiệm.
        </p>
        <p>
          Đơn vị chịu trách nhiệm xử lý dữ liệu: <OwnerConfirm>tên cá nhân hoặc tổ chức vận hành CoNexus và địa chỉ liên hệ</OwnerConfirm>.
        </p>
      </>
    ),
  },
  {
    id: "du-lieu",
    title: "Dữ liệu chúng tôi thu thập",
    body: (
      <>
        <p>Chúng tôi chỉ thu thập những gì bạn cung cấp hoặc những gì cần để dịch vụ hoạt động:</p>
        <Bullets
          items={[
            <><strong className="font-medium text-ink">Tài khoản:</strong> email, tên hiển thị và mật khẩu. Mật khẩu chỉ được lưu dưới dạng băm (Argon2), không ai đọc được.</>,
            <><strong className="font-medium text-ink">Hồ sơ bạn tự nhập:</strong> trường, chuyên ngành, năm học, lĩnh vực quan tâm, mục tiêu, vai trò mong muốn, kỹ năng, số giờ mỗi tuần và lịch rảnh. Thông tin liên hệ là không bắt buộc.</>,
            <><strong className="font-medium text-ink">Bằng chứng kỹ năng:</strong> nội dung bạn dán hoặc tải lên từ CV, portfolio hay mô tả dự án. Tệp CV không được lưu; chỉ những câu có nhắc tới kỹ năng được giữ lại làm gợi ý để bạn xác nhận hoặc từ chối.</>,
            <><strong className="font-medium text-ink">Xác minh sinh viên (không bắt buộc):</strong> chỉ tên miền email trường được giữ lại. Địa chỉ email sinh viên chỉ dùng để gửi liên kết xác minh.</>,
            <><strong className="font-medium text-ink">Hoạt động trên CoNexus:</strong> cuộc thi bạn theo dõi hoặc quan tâm, đội, lời mời, yêu cầu tham gia, kết nối, tin nhắn trong đội, thông báo, báo cáo vi phạm, người bạn chặn và thông tin cuộc thi bạn gửi.</>,
            <><strong className="font-medium text-ink">Dữ liệu kỹ thuật:</strong> phiên đăng nhập (kèm thông tin trình duyệt), địa chỉ IP trong nhật ký bảo mật khi bạn đăng ký và khi có thao tác quan trọng như đăng nhập trang quản trị hay yêu cầu xóa tài khoản, và bộ đếm giới hạn số lần thử để chống lạm dụng.</>,
            <><strong className="font-medium text-ink">Số liệu sử dụng ẩn danh:</strong> lượt xem trang cuộc thi, lượt bấm vào liên kết đăng ký hoặc thể lệ của ban tổ chức, và tìm kiếm không có kết quả. Mỗi sự kiện chỉ ghi tên sự kiện, cuộc thi, thời điểm, bạn có đăng nhập hay không. Không ghi mã người dùng, IP, trình duyệt, đường dẫn, nội dung tìm kiếm hay trang giới thiệu.</>,
          ]}
        />
      </>
    ),
  },
  {
    id: "google",
    title: "Dữ liệu nhận từ Google",
    body: (
      <>
        <p>
          Khi bạn chọn “Đăng nhập bằng Google” hoặc liên kết Google trong Cài đặt, CoNexus chỉ yêu cầu các quyền cơ bản{" "}
          <code className="rounded-sm bg-surface-2 px-1 text-[13px]">openid</code>, <code className="rounded-sm bg-surface-2 px-1 text-[13px]">email</code>{" "}
          và <code className="rounded-sm bg-surface-2 px-1 text-[13px]">profile</code>. Từ Google, chúng tôi nhận:
        </p>
        <Bullets
          items={[
            "mã định danh tài khoản Google, dùng để nhận ra bạn ở lần đăng nhập sau (tài khoản được nhận diện bằng mã này, không bằng email);",
            "địa chỉ email và cho biết Google đã xác minh email đó hay chưa;",
            "tên của bạn, dùng làm tên hiển thị ban đầu khi tạo tài khoản mới (bạn có thể đổi).",
          ]}
        />
        <p>
          CoNexus không nhận mật khẩu Google và không lưu access token hay refresh token của Google. Chúng tôi không truy cập Gmail, Drive,
          danh bạ hay bất kỳ dữ liệu Google nào khác. Một tài khoản Google không bao giờ tự động được gộp vào tài khoản CoNexus có cùng
          email: chủ tài khoản phải đăng nhập bằng mật khẩu rồi tự liên kết. Bạn có thể hủy liên kết trong{" "}
          <Link className="link" href="/settings#sign-in">Cài đặt</Link>.
        </p>
        <p>
          Dữ liệu nhận từ Google chỉ dùng để đăng nhập và hiển thị tài khoản của bạn. Chúng tôi không bán, không dùng cho quảng cáo, không
          chuyển cho bên khác ngoài các nhà cung cấp hạ tầng nêu ở mục{" "}
          <a className="link" href="#chia-se">Chia sẻ dữ liệu</a>, và không dùng để huấn luyện mô hình trí tuệ nhân tạo. Việc sử
          dụng thông tin nhận từ Google API tuân thủ{" "}
          <a className="link" href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener noreferrer" target="_blank">
            Google API Services User Data Policy
          </a>
          , bao gồm các yêu cầu Limited Use.
        </p>
      </>
    ),
  },
  {
    id: "github",
    title: "GitHub",
    body: (
      <p>
        Kết nối GitHub là tùy chọn. Khi bạn kết nối, CoNexus lưu mã truy cập GitHub ở dạng mã hóa và chỉ phân tích những repository công
        khai bạn chọn, bằng phân tích tĩnh: danh sách thư viện, tệp cấu hình, câu lệnh import và tỷ lệ commit của bạn. Mã không được chạy,
        tệp có thể chứa bí mật không được đọc và mã nguồn không được gửi cho nhà cung cấp trí tuệ nhân tạo. Ngắt kết nối GitHub sẽ xóa mọi
        bằng chứng lấy từ GitHub.
      </p>
    ),
  },
  {
    id: "muc-dich",
    title: "Mục đích sử dụng",
    body: (
      <Bullets
        items={[
          "đăng nhập, giữ phiên và bảo vệ tài khoản;",
          "gợi ý cuộc thi và đồng đội, kiểm tra điều kiện tham gia, cho biết đội còn thiếu kỹ năng gì;",
          "gửi nhắc hạn và thông báo khi thông tin cuộc thi bạn theo dõi thay đổi, theo lựa chọn của bạn;",
          "kiểm duyệt nội dung, xử lý báo cáo vi phạm và chống lạm dụng;",
          "đếm số liệu sử dụng ẩn danh để cải thiện danh mục cuộc thi.",
        ]}
      />
    ),
  },
  {
    id: "ai",
    title: "Trí tuệ nhân tạo",
    body: (
      <>
        <p>
          Trợ lý CoNexus và chức năng soạn tin tuyển thành viên có thể dùng một mô hình ngôn ngữ của bên thứ ba. Khi đó, câu hỏi của bạn và
          phần dữ liệu cần để trả lời được gửi cho nhà cung cấp mô hình: thông tin cuộc thi, và khi bạn hỏi về chính mình hoặc đội của mình,
          bản tóm tắt hồ sơ (tên hiển thị, chuyên ngành, năm học, mục tiêu, vai trò mong muốn, kỹ năng và mức bằng chứng) hoặc mức độ phủ
          kỹ năng của đội. Email, mật khẩu, thông tin liên hệ, nội dung CV và mã nguồn không được gửi đi. Nội dung câu hỏi và câu trả lời
          không được ghi vào nhật ký của CoNexus.
        </p>
        <p>
          Nhà cung cấp mô hình hiện cấu hình: <OwnerConfirm>tên nhà cung cấp (ví dụ Google Gemini API), gói dịch vụ đang dùng và điều khoản xử
          lý dữ liệu của gói đó, đặc biệt việc nhà cung cấp có dùng nội dung gửi tới để cải thiện sản phẩm hay không</OwnerConfirm>.
        </p>
        <p>
          CoNexus cũng dùng mô hình ngôn ngữ để đọc trang công khai của các cuộc thi khi cập nhật danh mục; việc này không dùng dữ liệu cá
          nhân. Gợi ý và kiểm tra điều kiện chỉ là tham khảo; CoNexus không suy đoán năng lực hay tính cách từ giới tính, trường học hoặc
          ảnh đại diện.
        </p>
      </>
    ),
  },
  {
    id: "chia-se",
    title: "Chia sẻ dữ liệu và nhà cung cấp dịch vụ",
    body: (
      <>
        <p>CoNexus không bán dữ liệu cá nhân và không dùng dữ liệu cho quảng cáo. Dữ liệu chỉ đi tới:</p>
        <Bullets
          items={[
            <>nhà cung cấp hạ tầng lưu trữ và chạy ứng dụng: Vercel (máy chủ ứng dụng) và <OwnerConfirm>nhà cung cấp cơ sở dữ liệu và khu vực máy chủ</OwnerConfirm>;</>,
            <>nhà cung cấp gửi email, khi tính năng gửi email được bật: <OwnerConfirm>tên dịch vụ email</OwnerConfirm>;</>,
            <>nhà cung cấp mô hình ngôn ngữ, trong phạm vi nêu ở mục <a className="link" href="#ai">Trí tuệ nhân tạo</a>;</>,
            "Google và GitHub, chỉ khi bạn chủ động đăng nhập hoặc kết nối;",
            "cơ quan nhà nước có thẩm quyền, khi pháp luật yêu cầu.",
          ]}
        />
        <p>
          Một số nhà cung cấp trên đặt máy chủ ở ngoài Việt Nam, nên dữ liệu có thể được chuyển ra nước ngoài để xử lý.{" "}
          <OwnerConfirm>các thủ tục chuyển dữ liệu cá nhân ra nước ngoài theo quy định hiện hành đã được thực hiện hay chưa</OwnerConfirm>
        </p>
        <p>
          Khi bạn bấm vào liên kết đăng ký hay thể lệ, bạn rời CoNexus và chuyển sang trang của ban tổ chức; chính sách của trang đó được
          áp dụng.
        </p>
      </>
    ),
  },
  {
    id: "hien-thi",
    title: "Ai thấy thông tin của bạn",
    body: (
      <p>
        Bạn chọn hồ sơ hiển thị với mọi người, chỉ thành viên đã đăng nhập, hoặc chỉ đồng đội và người đã kết nối. Bạn chỉ xuất hiện trong
        danh sách tìm đội của một cuộc thi khi tự bật tùy chọn đó. Thông tin liên hệ chỉ hiển thị với thành viên cùng đội và người đã đồng ý
        kết nối. Ban tổ chức chỉ thấy số liệu tổng hợp. Người kiểm duyệt của CoNexus xem được nội dung bị báo cáo để xử lý.
      </p>
    ),
  },
  {
    id: "cookie",
    title: "Cookie và lưu trữ trên trình duyệt",
    body: (
      <>
        <p>CoNexus chỉ dùng cookie cần thiết, không dùng cookie quảng cáo hay công cụ phân tích của bên thứ ba:</p>
        <Bullets
          items={[
            "cookie phiên đăng nhập (HttpOnly), hết hạn sau 30 ngày không dùng hoặc khi bạn đăng xuất;",
            "cookie phiên của trang quản trị, chỉ cho người kiểm duyệt, hết hạn sau 4 giờ không dùng và tối đa 24 giờ;",
            "cookie tạm thời trong lúc đăng nhập bằng Google hoặc kết nối GitHub, hết hạn sau 10 phút.",
          ]}
        />
        <p>
          Trình duyệt của bạn còn lưu giao diện sáng hoặc tối bạn chọn, lời nhắc hồ sơ bạn đã ẩn, và một mã ngẫu nhiên theo từng thẻ trình
          duyệt để không đếm trùng lượt xem. Mã này không gắn với tài khoản và mất khi đóng thẻ.
        </p>
      </>
    ),
  },
  {
    id: "luu-tru",
    title: "Thời gian lưu và xóa dữ liệu",
    body: (
      <>
        <Bullets
          items={[
            "Hồ sơ, kỹ năng, bằng chứng và hoạt động được lưu đến khi bạn xóa chúng hoặc xóa tài khoản.",
            "Liên kết xác nhận email có hiệu lực 48 giờ, liên kết xác minh sinh viên 24 giờ, liên kết đặt lại mật khẩu 1 giờ. Bản sao thư đã gửi được xóa sau 7 ngày.",
            "Phiên đăng nhập hết hạn bị xóa định kỳ. Số liệu sử dụng ẩn danh được xóa sau 180 ngày.",
            <>Nhật ký bảo mật (kèm địa chỉ IP) được giữ để điều tra lạm dụng: <OwnerConfirm>thời hạn lưu nhật ký bảo mật</OwnerConfirm>.</>,
            <>Bản sao lưu cơ sở dữ liệu: <OwnerConfirm>có sao lưu hay không và thời hạn giữ bản sao lưu</OwnerConfirm>.</>,
          ]}
        />
        <p>
          Khi bạn xóa tài khoản trong <Link className="link" href="/settings#data">Cài đặt</Link>, CoNexus xóa vĩnh viễn hồ sơ, kỹ năng, bằng
          chứng, dữ liệu GitHub, liên kết Google, phiên đăng nhập và thư đã gửi tới email của bạn. Đội bạn làm trưởng được chuyển cho thành
          viên lâu nhất hoặc giải tán nếu không còn ai. Tin nhắn bạn đã gửi trong đội và thông tin cuộc thi bạn đã gửi vẫn còn cho những
          người khác nhưng không còn gắn với bạn; nhật ký kiểm duyệt chỉ giữ mã định danh đã ẩn danh.
        </p>
      </>
    ),
  },
  {
    id: "bao-ve",
    title: "Bảo vệ dữ liệu",
    body: (
      <p>
        Mật khẩu được băm bằng Argon2. Mã truy cập GitHub được mã hóa khi lưu. Phiên đăng nhập dùng cookie HttpOnly, và mọi thao tác thay đổi
        dữ liệu được kiểm tra nguồn gửi để chống giả mạo yêu cầu. Trên môi trường chính thức, kết nối dùng HTTPS. Không hệ thống nào an toàn
        tuyệt đối; nếu phát hiện sự cố ảnh hưởng tới dữ liệu của bạn, chúng tôi sẽ thông báo theo quy định của pháp luật.
      </p>
    ),
  },
  {
    id: "quyen",
    title: "Quyền của bạn",
    body: (
      <>
        <p>Bạn có quyền:</p>
        <Bullets
          items={[
            <>xem và sửa hồ sơ, ẩn hoặc từ chối từng kỹ năng và bằng chứng trong <Link className="link" href="/me/skills">Hồ sơ năng lực</Link>;</>,
            <>tải xuống toàn bộ dữ liệu của bạn và xóa tài khoản vĩnh viễn trong <Link className="link" href="/settings#data">Cài đặt</Link>;</>,
            "rút lại sự đồng ý bằng cách tắt hiển thị trong danh sách tìm đội, ngắt kết nối GitHub, hủy liên kết Google hoặc xóa tài khoản;",
            <>yêu cầu giải thích về việc xử lý dữ liệu, phản đối hoặc khiếu nại qua kênh ở mục <a className="link" href="#lien-he">Liên hệ</a>.</>,
          ]}
        />
        <p>
          CoNexus được thiết kế theo các nguyên tắc của Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15: đồng ý rõ ràng, giới hạn mục đích, tối
          thiểu hóa dữ liệu và quyền xóa. Việc đánh giá tuân thủ pháp lý đầy đủ chưa được thực hiện bởi đơn vị chuyên môn.
        </p>
      </>
    ),
  },
  {
    id: "do-tuoi",
    title: "Độ tuổi",
    body: (
      <p>
        CoNexus dành cho sinh viên. <OwnerConfirm>độ tuổi tối thiểu được dùng dịch vụ và cách xử lý khi người dùng chưa đủ tuổi theo quy định về
        dữ liệu cá nhân của trẻ em</OwnerConfirm>
      </p>
    ),
  },
  {
    id: "thay-doi",
    title: "Thay đổi chính sách",
    body: (
      <p>
        Khi cách CoNexus xử lý dữ liệu thay đổi, chính sách này được cập nhật và ngày ở đầu trang thay đổi theo. Cách báo trước cho
        người dùng về thay đổi quan trọng: <OwnerConfirm>kênh và thời gian báo trước</OwnerConfirm>.
      </p>
    ),
  },
  {
    id: "lien-he",
    title: "Liên hệ",
    body: (
      <p>
        Câu hỏi, yêu cầu về dữ liệu cá nhân hoặc khiếu nại: <OwnerConfirm>email hoặc kênh liên hệ chính thức về dữ liệu cá nhân</OwnerConfirm>.
        Xem thêm <Link className="link" href="/terms">Điều khoản sử dụng</Link>.
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Chính sách bảo mật"
      updated={UPDATED}
      intro={
        <p>
          Chính sách này cho biết CoNexus thu thập dữ liệu gì, dùng để làm gì, chia sẻ với ai, lưu bao lâu và bạn có những quyền gì. Tóm
          tắt: chúng tôi chỉ dùng dữ liệu để giúp bạn tìm cuộc thi và đồng đội, không bán dữ liệu, không quảng cáo, và bạn có thể tải xuống
          hoặc xóa toàn bộ dữ liệu bất kỳ lúc nào.
        </p>
      }
      sections={SECTIONS}
    />
  );
}
