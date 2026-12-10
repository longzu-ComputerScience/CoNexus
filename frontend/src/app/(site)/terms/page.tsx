import type { Metadata } from "next";
import Link from "next/link";

import { Bullets, LegalPage, OwnerConfirm, type LegalSection } from "@/components/legal";

export const metadata: Metadata = {
  title: "Điều khoản sử dụng",
  description: "Điều kiện sử dụng CoNexus: tài khoản, thông tin cuộc thi, gợi ý và trợ lý, nội dung người dùng, hành vi bị cấm và kiểm duyệt.",
};

const UPDATED = "10/12/2026";

const SECTIONS: LegalSection[] = [
  {
    id: "dich-vu",
    title: "CoNexus là gì",
    body: (
      <>
        <p>
          CoNexus giúp sinh viên tìm cuộc thi, kiểm tra điều kiện tham gia, tìm đồng đội và lập đội. Dịch vụ do{" "}
          <OwnerConfirm>tên cá nhân hoặc tổ chức vận hành</OwnerConfirm> vận hành và đang trong giai đoạn thử nghiệm: tính năng có thể thay
          đổi, tạm ngừng hoặc gặp lỗi.
        </p>
        <p>
          Khi dùng CoNexus, bạn đồng ý với các điều khoản này và <Link className="link" href="/privacy">Chính sách bảo mật</Link>. Nếu không
          đồng ý, vui lòng không sử dụng dịch vụ.
        </p>
      </>
    ),
  },
  {
    id: "tai-khoan",
    title: "Tài khoản",
    body: (
      <Bullets
        items={[
          "Bạn cung cấp thông tin đúng về bản thân và không mạo danh người khác.",
          "Bạn giữ bí mật mật khẩu và chịu trách nhiệm về hoạt động trên tài khoản của mình. Hãy đổi mật khẩu ngay nếu nghi ngờ tài khoản bị dùng trái phép.",
          "Đăng nhập bằng Google hoặc kết nối GitHub chịu thêm điều khoản của Google và GitHub.",
          <>Độ tuổi được dùng dịch vụ: <OwnerConfirm>độ tuổi tối thiểu</OwnerConfirm>.</>,
        ]}
      />
    ),
  },
  {
    id: "thong-tin-cuoc-thi",
    title: "Thông tin cuộc thi",
    body: (
      <>
        <p>
          Thông tin cuộc thi được tổng hợp từ nguồn công khai, từ người dùng gửi và từ ban tổ chức, kèm nguồn gốc của từng thông tin. CoNexus
          không phải ban tổ chức của các cuộc thi này. Thông tin có thể thiếu, sai hoặc chưa kịp cập nhật; thể lệ, hạn đăng ký và kết quả
          chính thức là thông tin do ban tổ chức công bố. Hãy kiểm tra trên trang của ban tổ chức trước khi đăng ký.
        </p>
        <p>
          Việc đăng ký, nộp bài và nhận giải diễn ra giữa bạn và ban tổ chức. Nếu thấy thông tin sai, hãy báo cho chúng tôi từ trang cuộc thi.
        </p>
      </>
    ),
  },
  {
    id: "goi-y",
    title: "Gợi ý, kiểm tra điều kiện và trợ lý",
    body: (
      <p>
        Gợi ý cuộc thi và đồng đội, kết quả kiểm tra điều kiện, mức độ phủ kỹ năng của đội và câu trả lời của trợ lý được tạo tự động từ dữ
        liệu hiện có, đôi khi bằng mô hình ngôn ngữ. Chúng chỉ để tham khảo, có thể sai và không bảo đảm bạn đủ điều kiện, được nhận vào
        đội hay đạt giải. Bản nháp do trợ lý soạn chỉ được dùng khi bạn xem lại và tự gửi.
      </p>
    ),
  },
  {
    id: "noi-dung",
    title: "Nội dung của bạn",
    body: (
      <p>
        Bạn giữ quyền đối với nội dung mình tạo: hồ sơ, bằng chứng kỹ năng, tin nhắn, tin tuyển thành viên và thông tin cuộc thi bạn gửi. Bạn
        cho phép CoNexus lưu trữ và hiển thị nội dung đó trong phạm vi các chức năng của dịch vụ và theo lựa chọn hiển thị của bạn. Bạn chịu
        trách nhiệm về nội dung mình đăng và chỉ đăng nội dung bạn có quyền chia sẻ.
      </p>
    ),
  },
  {
    id: "cam",
    title: "Hành vi bị cấm",
    body: (
      <Bullets
        items={[
          "quấy rối, đe dọa, phân biệt đối xử hoặc gửi nội dung xúc phạm tới người khác;",
          "gửi thư rác, lời mời hàng loạt hoặc quảng cáo không được yêu cầu;",
          "mạo danh người khác, ban tổ chức hoặc CoNexus;",
          "cố ý gửi thông tin cuộc thi sai hoặc gây hiểu nhầm;",
          "thu thập dữ liệu của người dùng khác, kể cả bằng công cụ tự động;",
          "tìm cách vượt qua giới hạn truy cập, phân quyền hoặc cơ chế bảo mật, hoặc làm quá tải hệ thống;",
          "dùng CoNexus cho mục đích trái pháp luật.",
        ]}
      />
    ),
  },
  {
    id: "kiem-duyet",
    title: "Báo cáo và kiểm duyệt",
    body: (
      <p>
        Bạn có thể báo cáo nội dung hoặc người dùng vi phạm và chặn người dùng khác. Người kiểm duyệt của CoNexus xem xét báo cáo và có thể gỡ
        thông tin cuộc thi hoặc tạm khóa tài khoản vi phạm các điều khoản này.
      </p>
    ),
  },
  {
    id: "ban-to-chuc",
    title: "Dành cho ban tổ chức",
    body: (
      <p>
        Tài khoản ban tổ chức được dùng để xác nhận và cập nhật thông tin cuộc thi của chính mình. Ban tổ chức cam kết thông tin cung cấp là
        chính xác và chỉ thấy số liệu tổng hợp về người dùng, không thấy dữ liệu cá nhân của từng người.
      </p>
    ),
  },
  {
    id: "ben-thu-ba",
    title: "Dịch vụ của bên thứ ba",
    body: (
      <p>
        CoNexus có liên kết tới trang của ban tổ chức và dùng dịch vụ của Google và GitHub khi bạn chọn. Chúng tôi không kiểm soát và không
        chịu trách nhiệm về nội dung hay cách các trang và dịch vụ đó xử lý dữ liệu.
      </p>
    ),
  },
  {
    id: "trach-nhiem",
    title: "Giới hạn trách nhiệm",
    body: (
      <p>
        CoNexus được cung cấp theo hiện trạng, trong giai đoạn thử nghiệm. Trong phạm vi pháp luật cho phép, CoNexus không chịu trách nhiệm về
        thiệt hại phát sinh từ việc dựa vào thông tin cuộc thi hay gợi ý tự động, từ quan hệ giữa các thành viên trong đội, hoặc từ việc
        dịch vụ bị gián đoạn. <OwnerConfirm>phạm vi giới hạn trách nhiệm phù hợp với pháp luật áp dụng</OwnerConfirm>
      </p>
    ),
  },
  {
    id: "cham-dut",
    title: "Chấm dứt",
    body: (
      <p>
        Bạn có thể ngừng dùng và xóa tài khoản bất kỳ lúc nào trong <Link className="link" href="/settings#data">Cài đặt</Link>. CoNexus có
        thể tạm khóa hoặc chấm dứt tài khoản vi phạm các điều khoản này. Dữ liệu sau khi xóa tài khoản được xử lý như mô tả trong{" "}
        <Link className="link" href="/privacy#luu-tru">Chính sách bảo mật</Link>.
      </p>
    ),
  },
  {
    id: "thay-doi",
    title: "Thay đổi điều khoản",
    body: (
      <p>
        Khi điều khoản thay đổi, ngày ở đầu trang được cập nhật. Tiếp tục dùng CoNexus sau thay đổi nghĩa là bạn đồng ý với điều khoản mới.
        Cách báo trước cho người dùng: <OwnerConfirm>kênh và thời gian báo trước thay đổi quan trọng</OwnerConfirm>.
      </p>
    ),
  },
  {
    id: "luat",
    title: "Luật áp dụng và giải quyết tranh chấp",
    body: (
      <p>
        <OwnerConfirm>luật áp dụng (dự kiến pháp luật Việt Nam) và cơ quan hoặc cách thức giải quyết tranh chấp</OwnerConfirm>
      </p>
    ),
  },
  {
    id: "lien-he",
    title: "Liên hệ",
    body: (
      <p>
        Câu hỏi về điều khoản: <OwnerConfirm>email hoặc kênh liên hệ chính thức</OwnerConfirm>.
      </p>
    ),
  },
];

export default function TermsPage() {
  return (
    <LegalPage
      title="Điều khoản sử dụng"
      updated={UPDATED}
      intro={<p>Các điều khoản dưới đây áp dụng khi bạn truy cập hoặc dùng CoNexus, kể cả khi không đăng nhập.</p>}
      sections={SECTIONS}
    />
  );
}
